import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { addMachine, eventually, fakeSsh, freePort, listMachines, makeTestHome, type TestHome } from "./machine-helpers.ts";

/**
 * A second machine set up once as a ตัวรันประจำเครื่อง: its service, its SSH
 * tunnel and the everyday commands (multi-machine-runs ticket 07, ADR-0007).
 *
 * Everything runs in a throwaway HOME with DEVBOARD_SERVICE=none (the "service"
 * is a background process, the generated service file is only read) and a fake
 * `ssh` first on PATH. No real service manager and no real ssh is ever called.
 */

let board: TestBoard;
const homes: (TestHome & { ssh: ReturnType<typeof fakeSsh>; run: TestHome["devboard"] })[] = [];

/** A machine whose `runner setup` installs the service, with fast heartbeats. */
function machine() {
  const h = makeTestHome();
  const ssh = fakeSsh(join(h.home, "fake-bin"));
  const env = {
    DEVBOARD_RUNNER_NO_SERVICE: "",
    DEVBOARD_RUNNER_HEARTBEAT_MS: "100",
    DEVBOARD_RUNNER_RETRY_MS: "100",
    PATH: `${ssh.dir}:${h.env.PATH}`,
  };
  const made = { ...h, ssh, run: (args: string[], extra: Record<string, string> = {}) => h.devboard(args, { ...env, ...extra }) };
  homes.push(made);
  return made;
}

const status = async (m: { run: TestHome["devboard"] }) => JSON.parse((await m.run(["status", "--json"])).out);
const connected = async () => (await listMachines(board))[0]!.connected;

beforeEach(async () => {
  board = await startTestBoard({ machines: { offlineAfterMs: 600, sweepMs: 50 } });
});

afterEach(async () => {
  for (const h of homes.splice(0)) {
    // The runner was started detached by `setup` / `start`, so stop it through the CLI.
    if (existsSync(h.paths.runnerConfigFile)) await h.run(["stop"]);
    await h.cleanup();
  }
  await board.stop();
});

test("`runner setup` registers a service that runs `devboard runner`, starts it, and the machine connects", async () => {
  const { token } = await addMachine(board);
  const m = machine();

  const res = await m.run(["runner", "setup", "--board", board.url, "--token", token]);

  expect(res.err).toBe("");
  expect(res.code).toBe(0);
  const service = readFileSync(m.paths.runnerServiceFile, "utf8");
  expect(service).toContain("runner");
  expect(service).not.toContain("serve");
  expect(service).toContain(process.platform === "darwin" ? "<string>dev.devboard.runner</string>" : "KillMode=process");
  // The board's own service and database are not created on a runner machine.
  expect(existsSync(m.paths.serviceFile)).toBe(false);
  expect(existsSync(m.paths.dbPath)).toBe(false);
  expect(existsSync(m.paths.configFile)).toBe(false);
  await eventually(connected);
}, 20_000);

test("status, stop, start, logs and open are about the runner on a runner machine", async () => {
  const { token } = await addMachine(board);
  const m = machine();
  await m.run(["runner", "setup", "--board", board.url, "--token", token]);
  await eventually(connected);

  expect(await status(m)).toMatchObject({
    mode: "runner",
    running: true,
    board: board.url,
    reachable: true,
    machine: "macbook",
    connected: true,
    tunnel: null,
    repos: [],
    runs: [],
    service: "none",
  });
  const text = (await m.run(["status"])).out;
  expect(text).toContain(board.url);
  expect(text).toContain("ระบบที่ประกาศ");
  expect(text).toContain("การรันที่ค้าง");
  expect((await m.run(["open"])).out.trim()).toBe(board.url);
  expect((await m.run(["logs"])).out).toContain("ต่อบอร์ดแล้ว");

  const stopped = await m.run(["stop"]);
  expect(stopped.code).toBe(0);
  expect(await status(m)).toMatchObject({ running: false, reachable: true });
  await eventually(async () => !(await connected()));

  expect((await m.run(["start"])).code).toBe(0);
  await eventually(connected);
  expect((await m.run(["start"])).out).toContain("อยู่แล้ว");
  // Commands that need a board say this machine has none.
  const machineList = await m.run(["remote", "status"]);
  expect(machineList.code).toBe(1);
  expect(machineList.err).toContain("ตัวรัน");
}, 30_000);

test("status says so when the board cannot be reached", async () => {
  const m = machine();
  await m.run(["runner", "setup", "--board", `http://127.0.0.1:${freePort()}`, "--token", "dvm_x", "--no-check"]);

  const s = await status(m);

  expect(s).toMatchObject({ mode: "runner", running: true, reachable: false, machine: null });
  expect(s.problem).toContain("ต่อบอร์ดไม่ได้");
}, 20_000);

test("`runner setup --ssh` makes the runner open the tunnel itself, without ever asking for a password", async () => {
  const { token } = await addMachine(board);
  const m = machine();
  const local = freePort();
  const serverPort = new URL(board.url).port;

  const res = await m.run(["runner", "setup", "--board", `http://127.0.0.1:${local}`, "--token", token, "--ssh", "gun@server.invalid", "--port", serverPort]);

  expect(res.err).toBe("");
  expect(res.code).toBe(0);
  await eventually(connected);
  const call = m.ssh.calls().at(-1)!;
  expect(call.args).toContain("-N");
  expect(call.args[call.args.indexOf("-L") + 1]).toBe(`127.0.0.1:${local}:127.0.0.1:${serverPort}`);
  expect(call.args).toContain("BatchMode=yes");
  expect(call.args.at(-1)).toBe("gun@server.invalid");
  const s = await status(m);
  expect(s).toMatchObject({ url: `http://127.0.0.1:${local}`, reachable: true, tunnel: { target: "gun@server.invalid", up: true } });
  // The board's page is reachable on this machine at that same URL.
  expect((await fetch(`${s.url}/api/health`)).status).toBe(200);
  // No password or key is kept: only the target and the port.
  expect(JSON.parse(readFileSync(m.paths.runnerConfigFile, "utf8")).ssh).toEqual({ target: "gun@server.invalid", port: Number(serverPort) });

  await m.run(["stop"]);
  expect(await fetch(`${s.url}/api/health`).then(() => "open", () => "closed")).toBe("closed");
}, 30_000);

test("the runner opens the tunnel again when it drops", async () => {
  const { token } = await addMachine(board);
  const m = machine();
  const local = freePort();
  await m.run(["runner", "setup", "--board", `http://127.0.0.1:${local}`, "--token", token, "--ssh", "gun@server.invalid", "--port", new URL(board.url).port]);
  await eventually(connected);
  const first = (await status(m)).tunnel.pid as number;

  process.kill(first, "SIGKILL"); // (the fake ssh this test's runner started)

  const again = await eventually(async () => {
    const s = await status(m);
    return s.tunnel.up && s.tunnel.pid !== first && s.reachable ? s : null;
  });
  expect(again.tunnel.target).toBe("gun@server.invalid");
  expect((await m.run(["logs"])).out).toContain("จะต่อใหม่เอง");
  await Bun.sleep(700); // past the offline threshold: it is beating through the new tunnel
  expect(await connected()).toBe(true);
}, 30_000);

test("`runner setup --ssh` saves nothing when the tunnel cannot be opened", async () => {
  const { token } = await addMachine(board);
  const m = machine();

  const res = await m.run(["runner", "setup", "--board", `http://127.0.0.1:${freePort()}`, "--token", token, "--ssh", "down@server.invalid"]);

  expect(res.code).toBe(1);
  expect(res.err).toContain("Connection refused");
  expect(existsSync(m.paths.runnerConfigFile)).toBe(false);
  expect(existsSync(m.paths.runnerServiceFile)).toBe(false);
  expect((await m.run(["runner", "setup", "--token", token, "--ssh", "-oProxyCommand=evil"])).code).toBe(1);
  expect(m.ssh.calls().length).toBe(1);
}, 20_000);

test("a machine with a board becomes a runner only when the owner agrees; the board stops and its database stays", async () => {
  const { token } = await addMachine(board);
  const m = machine();
  // A board of its own, installed and running on this machine.
  const port = freePort();
  m.installBoard(port);
  m.spawn(["serve"], { DEVBOARD_PORT: String(port) });
  const local = `http://127.0.0.1:${port}/api/health`;
  await eventually(() => fetch(local).then((r) => r.ok, () => false));
  expect(existsSync(m.paths.dbPath)).toBe(true);

  const refused = await m.run(["runner", "setup", "--board", board.url, "--token", token]);

  expect(refused.code).toBe(1);
  expect(refused.err).toContain("บอร์ดในเครื่องนี้จะหยุด");
  expect(refused.err).toContain("--yes");
  expect((await fetch(local)).ok).toBe(true);
  expect(existsSync(m.paths.runnerConfigFile)).toBe(false);

  const res = await m.run(["runner", "setup", "--board", board.url, "--token", token, "--yes"]);

  expect(res.err).toBe("");
  expect(res.code).toBe(0);
  expect(res.out).toContain("บอร์ดในเครื่องนี้จะหยุด");
  expect(res.out).toContain(m.paths.dbPath);
  expect(await fetch(local).then(() => "up", () => "stopped")).toBe("stopped");
  expect(existsSync(m.paths.dbPath)).toBe(true);
  expect(existsSync(m.paths.serviceFile)).toBe(false);
  await eventually(connected);
  expect(await status(m)).toMatchObject({ mode: "runner", running: true, oldBoardDb: m.paths.dbPath });
}, 30_000);

test("a board that refuses the token is left running when the conversion fails", async () => {
  const m = machine();
  const port = freePort();
  m.installBoard(port);
  m.spawn(["serve"], { DEVBOARD_PORT: String(port) });
  const local = `http://127.0.0.1:${port}/api/health`;
  await eventually(() => fetch(local).then((r) => r.ok, () => false));

  const res = await m.run(["runner", "setup", "--board", board.url, "--token", "dvm_nope", "--yes"]);

  expect(res.code).toBe(1);
  expect(existsSync(m.paths.configFile)).toBe(true);
  expect(existsSync(m.paths.runnerConfigFile)).toBe(false);
}, 30_000);

test("uninstall on a runner machine stops the runner and removes its service; --purge removes the config", async () => {
  const { token } = await addMachine(board);
  const m = machine();
  await m.run(["runner", "setup", "--board", board.url, "--token", token]);
  await eventually(connected);
  const pid = (await status(m)).pid as number;

  // (`bin` is Bun itself when running from source: point it somewhere harmless before uninstalling)
  const config = JSON.parse(readFileSync(m.paths.runnerConfigFile, "utf8"));
  const { writeRunnerConfig } = await import("../src/runner/config.ts");
  writeRunnerConfig(m.paths, { ...config, bin: join(m.home, "devboard-bin") });

  const res = await m.run(["uninstall", "--purge"]);

  expect(res.err).toBe("");
  expect(res.code).toBe(0);
  expect(() => process.kill(pid, 0)).toThrow();
  expect(existsSync(m.paths.runnerServiceFile)).toBe(false);
  expect(existsSync(m.paths.runnerConfigFile)).toBe(false);
}, 20_000);
