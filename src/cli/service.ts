import { spawn } from "node:child_process";
import { mkdirSync, openSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Config, ServiceManager } from "./config.ts";
import { LAUNCHD_LABEL, RUNNER_LAUNCHD_LABEL, RUNNER_SYSTEMD_UNIT, SYSTEMD_UNIT, type Paths } from "./paths.ts";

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

/** One user service of this install: the board's, or the ตัวรันประจำเครื่อง's (ADR-0007). */
export type ServiceUnit = {
  /** launchd label. */
  label: string;
  /** systemd --user unit name. */
  systemd: string;
  file: string;
  logFile: string;
  description: string;
  /** What the service runs after the binary, e.g. `["serve"]`. */
  args: string[];
};

export const boardUnit = (paths: Paths): ServiceUnit => ({
  label: LAUNCHD_LABEL,
  systemd: SYSTEMD_UNIT,
  file: paths.serviceFile,
  logFile: paths.logFile,
  description: "Dev Command Center board (devboard)",
  args: ["serve"],
});

export const runnerUnit = (paths: Paths): ServiceUnit => ({
  label: RUNNER_LAUNCHD_LABEL,
  systemd: RUNNER_SYSTEMD_UNIT,
  file: paths.runnerServiceFile,
  logFile: paths.runnerLogFile,
  description: "Dev Command Center runner (devboard runner)",
  args: ["runner"],
});

const xml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Starts at login, restarts when it crashes (not after a clean `stop`). `command` = binary + arguments. */
export function launchdPlist(unit: ServiceUnit, command: string[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${unit.label}</string>
  <key>ProgramArguments</key>
  <array>
${command.map((part) => `    <string>${xml(part)}</string>`).join("\n")}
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
  <string>${xml(unit.logFile)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(unit.logFile)}</string>
</dict>
</plist>
`;
}

export function systemdUnit(unit: ServiceUnit, command: string[]): string {
  return `[Unit]
Description=${unit.description}

[Service]
ExecStart=${command.map((part) => `"${part}"`).join(" ")}
Restart=on-failure
RestartSec=2
# A restart must not kill the Agents this process started (ADR-0006).
KillMode=process
StandardOutput=append:${unit.logFile}
StandardError=append:${unit.logFile}

[Install]
WantedBy=default.target
`;
}

/** Always written (it documents how the service runs); only registered for a real manager. */
export function writeUnitFile(paths: Paths, unit: ServiceUnit, command: string[]) {
  mkdirSync(dirname(unit.file), { recursive: true });
  writeFileSync(unit.file, paths.serviceKind === "launchd" ? launchdPlist(unit, command) : systemdUnit(unit, command));
}

export function writeServiceFile(paths: Paths, bin: string) {
  const unit = boardUnit(paths);
  writeUnitFile(paths, unit, [bin, ...unit.args]);
}

// --- service control -------------------------------------------------------------

const domain = () => `gui/${process.getuid?.() ?? 0}`;

function sh(cmd: string[]): boolean {
  return Bun.spawnSync(cmd, { stdout: "ignore", stderr: "ignore" }).exitCode === 0;
}

/** Pid of the launchd job, or null when launchd has no live process for it. */
export function launchdPid(label: string = LAUNCHD_LABEL): number | null {
  const proc = Bun.spawnSync(["launchctl", "print", `${domain()}/${label}`], { stderr: "ignore" });
  const pid = proc.stdout.toString().match(/^\tpid = (\d+)$/m)?.[1];
  return pid ? Number(pid) : null;
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

type UnitName = Pick<ServiceUnit, "label" | "systemd">;
const BOARD: UnitName = { label: LAUNCHD_LABEL, systemd: SYSTEMD_UNIT };

export function isRegistered(manager: ServiceManager, unit: UnitName = BOARD): boolean {
  if (manager === "launchd") return sh(["launchctl", "print", `${domain()}/${unit.label}`]);
  if (manager === "systemd") return sh(["systemctl", "--user", "is-enabled", "--quiet", unit.systemd]);
  return false;
}

/** Register the service so it starts at login. Does not start it. */
export function register(manager: ServiceManager, unit: UnitName = BOARD) {
  // launchd: loading the agent also starts it, so unload any old copy here and
  // let `startUnit` bootstrap the fresh plist.
  if (manager === "launchd") sh(["launchctl", "bootout", `${domain()}/${unit.label}`]);
  if (manager !== "systemd") return;
  sh(["systemctl", "--user", "daemon-reload"]);
  if (!sh(["systemctl", "--user", "enable", unit.systemd])) throw new Error("systemctl --user enable failed");
}

export function unregister(paths: Paths, manager: ServiceManager, unit: ServiceUnit = boardUnit(paths)) {
  if (manager === "launchd") sh(["launchctl", "bootout", `${domain()}/${unit.label}`]);
  if (manager === "systemd") {
    sh(["systemctl", "--user", "disable", "--now", unit.systemd]);
  }
  rmSync(unit.file, { force: true });
  if (manager === "systemd") sh(["systemctl", "--user", "daemon-reload"]);
}

/**
 * Start a registered service, or with no service manager a detached background
 * process (`command`) logging to the unit's log file.
 */
export function startUnit(unit: ServiceUnit, manager: ServiceManager, command: string[], env: NodeJS.ProcessEnv = process.env) {
  mkdirSync(dirname(unit.logFile), { recursive: true });
  if (manager === "launchd") {
    if (isRegistered("launchd", unit)) {
      const kicked = sh(["launchctl", "kickstart", `${domain()}/${unit.label}`]);
      if (!kicked && launchdPid(unit.label) === null) throw new Error("launchctl kickstart failed");
    } else if (!sh(["launchctl", "bootstrap", domain(), unit.file])) throw new Error("launchctl bootstrap failed");
    return;
  }
  if (manager === "systemd") {
    if (!sh(["systemctl", "--user", "start", unit.systemd])) throw new Error("systemctl --user start failed");
    return;
  }
  const log = openSync(unit.logFile, "a");
  const child = spawn(command[0]!, command.slice(1), { detached: true, stdio: ["ignore", log, log], env });
  child.unref();
}

/** Ask the service manager to stop the service (SIGTERM). With no manager the caller signals the pid itself. */
export function signalStop(unit: UnitName, manager: ServiceManager) {
  if (manager === "launchd") sh(["launchctl", "kill", "SIGTERM", `${domain()}/${unit.label}`]);
  else if (manager === "systemd") sh(["systemctl", "--user", "stop", unit.systemd]);
}

export function startBoard(paths: Paths, config: Config) {
  const unit = boardUnit(paths);
  const env = { ...process.env };
  delete env.DEVBOARD_PORT;
  delete env.DEVBOARD_DB;
  startUnit(unit, config.service, [config.bin, ...unit.args], env);
}

/**
 * Stop this install's board; only ever signals the pid our own board reports.
 * Waits for the process to exit, not just for its port to close: launchd
 * ignores a `kickstart` while the old process is still shutting down.
 */
export async function stopBoard(paths: Paths, config: Config) {
  const pid = (await ourHealth(paths, config.port))?.pid;
  if (config.service !== "none") signalStop(BOARD, config.service);
  else if (pid) process.kill(pid, "SIGTERM");
  const gone = await waitFor(async () => {
    if (await ourHealth(paths, config.port)) return null;
    if (pid && isAlive(pid)) return null;
    if (config.service === "launchd" && launchdPid() !== null) return null;
    return true;
  });
  if (!gone) throw new Error("board did not stop in time");
}
