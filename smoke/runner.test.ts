/**
 * Smoke test for a second machine installed as a ตัวรันประจำเครื่อง
 * (multi-machine-runs ticket 07): `install.sh --runner`, the tunnel, the
 * everyday commands, and turning a board machine into a runner.
 *
 * Nothing real is touched: every command runs with a temporary HOME; `ssh` and
 * `launchctl` are fakes that come first on PATH (the fake ssh only forwards a
 * loopback port to the test's own board); elsewhere DEVBOARD_SERVICE=none.
 *
 *   bun run smoke
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { eventually, fakeSsh, freePort } from "../test/machine-helpers.ts";

const root = resolve(import.meta.dir, "..");
const work = mkdtempSync(join(tmpdir(), "devboard-runner-smoke-"));
const isMac = process.platform === "darwin";
const asset = `devboard-${process.platform}-${process.arch}`;
const fakeBin = join(work, "fake-bin");
const launchd = join(work, "launchd");
const ssh = fakeSsh(fakeBin);

/** One machine = one HOME. */
function machineAt(name: string) {
  const home = join(work, name);
  const bin = join(home, ".local/bin/devboard");
  const configDir = isMac ? join(home, "Library/Application Support/devboard") : join(home, ".config/devboard");
  return {
    home,
    bin,
    runnerConfig: join(configDir, "runner.json"),
    boardConfig: join(configDir, "config.json"),
    db: isMac ? join(configDir, "devboard.sqlite") : join(home, ".local/share/devboard/devboard.sqlite"),
    runnerService: isMac
      ? join(home, "Library/LaunchAgents/dev.devboard.runner.plist")
      : join(home, ".config/systemd/user/devboard-runner.service"),
    boardService: isMac
      ? join(home, "Library/LaunchAgents/dev.devboard.plist")
      : join(home, ".config/systemd/user/devboard.service"),
    async run(cmd: string[], extra: Record<string, string> = {}, stdin?: string) {
      const proc = Bun.spawn(cmd, {
        env: {
          HOME: home,
          PATH: `${fakeBin}:/usr/bin:/bin:/usr/sbin:/sbin`,
          DEVBOARD_SERVICE: "none",
          DEVBOARD_NO_BROWSER: "1",
          DEVBOARD_RUNNER_HEARTBEAT_MS: "200",
          DEVBOARD_RUNNER_RETRY_MS: "200",
          TMPDIR: tmpdir(),
          ...extra,
        },
        cwd: work,
        stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin),
        stdout: "pipe",
        stderr: "pipe",
      });
      const [out, err, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
      ]);
      return { code, out, err };
    },
    devboard(args: string[], extra: Record<string, string> = {}, stdin?: string) {
      return this.run([bin, ...args], extra, stdin);
    },
    async status(extra: Record<string, string> = {}) {
      return JSON.parse((await this.devboard(["status", "--json"], extra)).out);
    },
  };
}

const server = machineAt("server");
const macbook = machineAt("macbook");
const desktop = machineAt("desktop");
const LAUNCHD = { DEVBOARD_SERVICE: "launchd" };

/**
 * launchd for the `desktop` machine only: it knows the two labels, starts the
 * installed binary for each and records every call.
 */
const FAKE_LAUNCHCTL = `#!/bin/sh
S="${launchd}"
echo "$*" >> "$S/calls"
alive() { [ -f "$S/$1.pid" ] && kill -0 "$(cat "$S/$1.pid")" 2>/dev/null; }
launch() {
  case "$1" in
    dev.devboard) "${desktop.bin}" serve >/dev/null 2>&1 & ;;
    dev.devboard.runner) "${desktop.bin}" runner >/dev/null 2>&1 & ;;
    *) exit 1 ;;
  esac
  echo $! > "$S/$1.pid"
}
case "$1" in
  print)
    L="\${2##*/}"
    [ -f "$S/$L.loaded" ] || exit 113
    if alive "$L"; then printf '\\tstate = running\\n\\tpid = %s\\n' "$(cat "$S/$L.pid")"
    else printf '\\tstate = not running\\n'; fi ;;
  bootstrap) L="$(basename "$3" .plist)"; touch "$S/$L.loaded"; launch "$L" ;;
  kickstart) L="\${2##*/}"; alive "$L" || launch "$L" ;;
  kill) L="\${3##*/}"; if alive "$L"; then kill -TERM "$(cat "$S/$L.pid")"; fi ;;
  bootout) L="\${2##*/}"; if alive "$L"; then kill -TERM "$(cat "$S/$L.pid")"; fi; rm -f "$S/$L.loaded" ;;
esac
`;
const launchctlCalls = () => readFileSync(join(launchd, "calls"), "utf8").trim().split("\n");

function build(version: string) {
  const outdir = join(work, `dist-${version}`);
  const proc = Bun.spawnSync(
    [process.execPath, "run", join(root, "scripts/build.ts"), "--version", version, "--outdir", outdir],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
  return outdir;
}

let dist: string;
let newDist: string;
let serverUrl: string;
let serverPort: string;
const localPort = freePort();
const boardHere = `http://127.0.0.1:${localPort}`;

async function addMachine(name: string): Promise<string> {
  const res = await server.devboard(["machine", "add", name, "--json"]);
  expect(res.err).toBe("");
  return JSON.parse(res.out).token;
}

const machines = async () =>
  JSON.parse((await server.devboard(["machine", "list", "--json"])).out).machines as { name: string; connected: boolean; runnerVersion: string }[];
const machine = async (name: string) => (await machines()).find((m) => m.name === name);

beforeAll(async () => {
  mkdirSync(launchd, { recursive: true });
  writeFileSync(join(fakeBin, "launchctl"), FAKE_LAUNCHCTL, { mode: 0o755 });
  dist = build("0.0.1");
  newDist = build("0.0.2");
  // The server machine: an ordinary board install.
  const installed = await server.run(["sh", join(dist, "install.sh"), "--file", dist], { DEVBOARD_PORT: String(freePort()) });
  if (installed.code !== 0) throw new Error(installed.err);
  const s = await server.status();
  serverUrl = s.url;
  serverPort = String(s.port);
}, 180_000);

afterAll(async () => {
  for (const m of [macbook, server]) if (existsSync(m.bin)) await m.devboard(["stop"]);
  if (existsSync(desktop.bin)) await desktop.devboard(["stop"], LAUNCHD);
  rmSync(work, { recursive: true, force: true });
});

test("install.sh --runner sets a second machine up once: service, tunnel, connected; no board there", async () => {
  const token = await addMachine("macbook");

  const res = await macbook.run([
    "sh", join(dist, "install.sh"), "--file", dist,
    "--runner", "--board", boardHere, "--token", token, "--ssh", "gun@server.invalid", "--port", serverPort,
  ]);

  expect(res.err).toBe("");
  expect(res.code).toBe(0);
  expect(res.out).toContain("macbook");
  const service = readFileSync(macbook.runnerService, "utf8");
  expect(service).toContain(macbook.bin);
  expect(service).toContain("runner");
  expect(service).toContain(isMac ? "<key>KeepAlive</key>" : "KillMode=process");
  expect(existsSync(macbook.boardService)).toBe(false);
  expect(existsSync(macbook.db)).toBe(false);
  expect(statMode(macbook.runnerConfig)).toBe(0o600);
  await eventually(async () => (await machine("macbook"))?.connected);
  // ssh was asked for a forward only, and may never prompt.
  const call = ssh.calls().at(-1)!;
  expect(call.args.slice(0, 3)).toEqual(["-N", "-L", `127.0.0.1:${localPort}:127.0.0.1:${serverPort}`]);
  expect(call.args).toContain("BatchMode=yes");
}, 60_000);

function statMode(file: string) {
  return require("node:fs").statSync(file).mode & 0o777;
}

test("on the runner machine status shows the board, the connection, the tunnel, declared ระบบ and pending runs", async () => {
  const s = await macbook.status();

  expect(s).toMatchObject({
    mode: "runner",
    version: "0.0.1",
    running: true,
    board: boardHere,
    reachable: true,
    machine: "macbook",
    connected: true,
    tunnel: { target: "gun@server.invalid", up: true },
    service: "none",
  });
  expect(Array.isArray(s.repos)).toBe(true);
  expect(Array.isArray(s.runs)).toBe(true);
  const text = (await macbook.devboard(["status"])).out;
  for (const part of [boardHere, "SSH tunnel", "ระบบที่ประกาศ", "การรันที่ค้าง"]) expect(text).toContain(part);
});

test("open gives the central board's page through the tunnel; logs, stop and start control the runner", async () => {
  const opened = await macbook.devboard(["open"]);
  expect(opened.out.trim()).toBe(boardHere);
  const page = await fetch(boardHere);
  expect(page.status).toBe(200);
  expect(await page.text()).toContain("<title>");
  expect((await macbook.devboard(["logs"])).out).toContain("ต่อบอร์ดแล้ว");

  expect((await macbook.devboard(["stop"])).code).toBe(0);
  expect((await macbook.status()).running).toBe(false);
  await eventually(() => fetch(boardHere).then(() => false, () => true));

  expect((await macbook.devboard(["start"])).code).toBe(0);
  await eventually(async () => (await macbook.status()).reachable);
});

test("update replaces the binary and brings the runner back; the installer without --runner refuses", async () => {
  const res = await macbook.devboard(["update", "--file", join(newDist, asset)]);

  expect(res.err).toBe("");
  expect(res.code).toBe(0);
  expect(await macbook.status()).toMatchObject({ version: "0.0.2", runnerVersion: "0.0.2", running: true });
  await eventually(async () => (await machine("macbook"))?.runnerVersion === "0.0.2");

  const board = await macbook.run(["sh", join(newDist, "install.sh"), "--file", newDist]);
  expect(board.code).not.toBe(0);
  expect(board.err).toContain("--runner");
  expect(existsSync(macbook.boardConfig)).toBe(false);

  // Upgrading through the installer needs no flags again.
  const again = await macbook.run(["sh", join(newDist, "install.sh"), "--file", newDist, "--runner"]);
  expect(again.err).toBe("");
  expect(again.code).toBe(0);
  expect(await macbook.status()).toMatchObject({ running: true, reachable: true, tunnel: { up: true } });
}, 60_000);

test("uninstall removes the runner's service and binary and keeps its settings unless confirmed", async () => {
  const { pid } = await macbook.status();

  const res = await macbook.devboard(["uninstall"], {}, "n\n");

  expect(res.code).toBe(0);
  expect(() => process.kill(pid, 0)).toThrow();
  expect(existsSync(macbook.bin)).toBe(false);
  expect(existsSync(macbook.runnerService)).toBe(false);
  expect(existsSync(macbook.runnerConfig)).toBe(true);
  await eventually(() => fetch(boardHere).then(() => false, () => true));
});

test.if(isMac)(
  "a machine with a board under launchd becomes a runner: the board's service goes, its database stays",
  async () => {
    const token = await addMachine("desktop");
    const board = await desktop.run(["sh", join(dist, "install.sh"), "--file", dist], { ...LAUNCHD, DEVBOARD_PORT: String(freePort()) });
    expect(board.err).toBe("");
    const own = await desktop.status(LAUNCHD);
    expect(own).toMatchObject({ running: true, service: "launchd" });

    const refused = await desktop.run(["sh", join(dist, "install.sh"), "--file", dist, "--runner", "--board", serverUrl, "--token", token], LAUNCHD);
    expect(refused.code).not.toBe(0);
    expect(refused.err).toContain("บอร์ดในเครื่องนี้จะหยุด");
    expect((await desktop.status(LAUNCHD)).running).toBe(true);

    // The server refuses the token: the board here is started again and keeps its service.
    const bootouts = () => launchctlCalls().filter((c) => /^bootout gui\/\d+\/dev\.devboard$/.test(c)).length;
    const before = bootouts();
    const failed = await desktop.devboard(["runner", "setup", "--board", serverUrl, "--token", "dvm_nope", "--yes"], LAUNCHD);
    expect(failed.code).toBe(1);
    expect(failed.err).toContain("เปิดกลับแล้ว");
    expect(await desktop.status(LAUNCHD)).toMatchObject({ running: true, service: "launchd", serviceRegistered: true });
    expect(bootouts()).toBe(before);
    expect(existsSync(desktop.runnerConfig)).toBe(false);

    const res = await desktop.run(
      ["sh", join(dist, "install.sh"), "--file", dist, "--runner", "--board", serverUrl, "--token", token, "--yes"],
      LAUNCHD,
    );

    expect(res.err).toBe("");
    expect(res.code).toBe(0);
    expect(res.out).toContain("บอร์ดในเครื่องนี้จะหยุด");
    expect(await fetch(`${own.url}/api/health`).then(() => "up", () => "stopped")).toBe("stopped");
    expect(existsSync(desktop.db)).toBe(true);
    expect(existsSync(desktop.boardService)).toBe(false);
    expect(await desktop.status(LAUNCHD)).toMatchObject({
      mode: "runner",
      running: true,
      reachable: true,
      service: "launchd",
      serviceRegistered: true,
      oldBoardDb: desktop.db,
    });
    await eventually(async () => (await machine("desktop"))?.connected);
    const calls = launchctlCalls();
    expect(bootouts()).toBe(before + 1);
    expect(calls.some((c) => c.startsWith("bootstrap ") && c.endsWith("dev.devboard.runner.plist"))).toBe(true);

    const gone = await desktop.devboard(["uninstall"], LAUNCHD, "n\n");
    expect(gone.code).toBe(0);
    expect(launchctlCalls().at(-1)).toMatch(/^bootout gui\/\d+\/dev\.devboard\.runner$/);
    expect(existsSync(desktop.db)).toBe(true);
  },
  90_000,
);
