import { spawn } from "node:child_process";
import { mkdirSync, openSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Config, ServiceManager } from "./config.ts";
import { LAUNCHD_LABEL, SYSTEMD_UNIT, type Paths } from "./paths.ts";

/** What `GET /api/health` answers; null when no board is listening. */
export type Health = {
  ok: true;
  version: string;
  pid: number;
  dbPath: string;
  schemaVersion: number;
  agentsConnected: number;
};

export async function getHealth(port: number): Promise<Health | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(1000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as Health;
    return body.ok ? body : null;
  } catch {
    return null;
  }
}

/** Health of *this* install's board (same database), or null. */
export async function ourHealth(paths: Paths, port: number): Promise<Health | null> {
  const health = await getHealth(port);
  return health && health.dbPath === paths.dbPath ? health : null;
}

export async function waitFor<T>(check: () => Promise<T | null>, timeoutMs = 15_000): Promise<T | null> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value || Date.now() > end) return value;
    await Bun.sleep(100);
  }
}

/** launchd on macOS; systemd --user on Linux when available; else a background process. */
export function detectManager(paths: Paths): ServiceManager {
  if (paths.serviceKind === "launchd") return "launchd";
  const probe = Bun.spawnSync(["systemctl", "--user", "show-environment"], {
    stdout: "ignore",
    stderr: "ignore",
  });
  return probe.exitCode === 0 ? "systemd" : "none";
}

// --- service files -------------------------------------------------------------

const xml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Starts at login, restarts when it crashes (not after a clean `stop`). */
export function launchdPlist(paths: Paths, bin: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(bin)}</string>
    <string>serve</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>5</integer>
  <key>StandardOutPath</key>
  <string>${xml(paths.logFile)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(paths.logFile)}</string>
</dict>
</plist>
`;
}

export function systemdUnit(paths: Paths, bin: string): string {
  return `[Unit]
Description=Dev Command Center board (devboard)

[Service]
ExecStart="${bin}" serve
Restart=on-failure
RestartSec=2
StandardOutput=append:${paths.logFile}
StandardError=append:${paths.logFile}

[Install]
WantedBy=default.target
`;
}

/** Always written (it documents how the board runs); only registered for a real manager. */
export function writeServiceFile(paths: Paths, bin: string) {
  mkdirSync(dirname(paths.serviceFile), { recursive: true });
  const body = paths.serviceKind === "launchd" ? launchdPlist(paths, bin) : systemdUnit(paths, bin);
  writeFileSync(paths.serviceFile, body);
}

// --- service control -------------------------------------------------------------

const domain = () => `gui/${process.getuid?.() ?? 0}`;

function sh(cmd: string[]): boolean {
  return Bun.spawnSync(cmd, { stdout: "ignore", stderr: "ignore" }).exitCode === 0;
}

export function isRegistered(manager: ServiceManager): boolean {
  if (manager === "launchd") return sh(["launchctl", "print", `${domain()}/${LAUNCHD_LABEL}`]);
  if (manager === "systemd") return sh(["systemctl", "--user", "is-enabled", "--quiet", SYSTEMD_UNIT]);
  return false;
}

/** Register the service so the board starts at login. Does not start it. */
export function register(manager: ServiceManager) {
  // launchd: loading the agent also starts it, so unload any old copy here and
  // let `startBoard` bootstrap the fresh plist.
  if (manager === "launchd") sh(["launchctl", "bootout", `${domain()}/${LAUNCHD_LABEL}`]);
  if (manager !== "systemd") return;
  sh(["systemctl", "--user", "daemon-reload"]);
  if (!sh(["systemctl", "--user", "enable", SYSTEMD_UNIT])) throw new Error("systemctl --user enable failed");
}

export function unregister(paths: Paths, manager: ServiceManager) {
  if (manager === "launchd") sh(["launchctl", "bootout", `${domain()}/${LAUNCHD_LABEL}`]);
  if (manager === "systemd") {
    sh(["systemctl", "--user", "disable", "--now", SYSTEMD_UNIT]);
  }
  rmSync(paths.serviceFile, { force: true });
  if (manager === "systemd") sh(["systemctl", "--user", "daemon-reload"]);
}

export function startBoard(paths: Paths, config: Config) {
  mkdirSync(dirname(paths.logFile), { recursive: true });
  if (config.service === "launchd") {
    if (isRegistered("launchd")) sh(["launchctl", "kickstart", `${domain()}/${LAUNCHD_LABEL}`]);
    else if (!sh(["launchctl", "bootstrap", domain(), paths.serviceFile])) throw new Error("launchctl bootstrap failed");
    return;
  }
  if (config.service === "systemd") {
    if (!sh(["systemctl", "--user", "start", SYSTEMD_UNIT])) throw new Error("systemctl --user start failed");
    return;
  }
  // No service manager: a detached background process logging to the log file.
  const log = openSync(paths.logFile, "a");
  const env = { ...process.env };
  delete env.DEVBOARD_PORT;
  delete env.DEVBOARD_DB;
  const child = spawn(config.bin, ["serve"], { detached: true, stdio: ["ignore", log, log], env });
  child.unref();
}

/** Stop this install's board; only ever signals the pid our own board reports. */
export async function stopBoard(paths: Paths, config: Config) {
  if (config.service === "launchd") sh(["launchctl", "kill", "SIGTERM", `${domain()}/${LAUNCHD_LABEL}`]);
  else if (config.service === "systemd") sh(["systemctl", "--user", "stop", SYSTEMD_UNIT]);
  else {
    const health = await ourHealth(paths, config.port);
    if (health) process.kill(health.pid, "SIGTERM");
  }
  const gone = await waitFor(async () => ((await ourHealth(paths, config.port)) ? null : true));
  if (!gone) throw new Error("board did not stop in time");
}
