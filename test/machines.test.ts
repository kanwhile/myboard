import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { RUNNER_PROTOCOL } from "../src/core/runner-protocol.ts";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { addMachine, eventually, freePort, listMachines, makeTestHome, runnerFetch, type TestHome } from "./machine-helpers.ts";
import { openEventStream } from "./sse-helpers.ts";

/** เครื่อง and the ตัวรันประจำเครื่อง heartbeat (multi-machine-runs ticket 01, ADR-0007). */

let board: TestBoard;
let clock: Date | null;
const homes: TestHome[] = [];

function home(): TestHome {
  const h = makeTestHome();
  homes.push(h);
  return h;
}

beforeEach(async () => {
  clock = null;
  board = await startTestBoard({ now: () => clock ?? new Date(), machines: { sweepMs: 30 } });
});

afterEach(async () => {
  await Promise.all(homes.splice(0).map((h) => h.cleanup()));
  await board.stop();
});

/* ===== Owner: add / list / remove ===== */

test("adding a machine returns its token once and lists it as not connected", async () => {
  const { machine, token } = await addMachine(board, "macbook");

  expect(token).toStartWith("dvm_");
  expect(machine).toMatchObject({ name: "macbook", connected: false, lastSeenAt: null, runnerVersion: "" });

  const res = await board.get("/api/machines");
  const body = await res.json();
  expect(body.machines).toHaveLength(1);
  expect(body.machines[0]).toMatchObject({ id: machine.id, name: "macbook", connected: false });
  expect(JSON.stringify(body)).not.toContain(token);
  expect(JSON.stringify(body)).not.toContain("hash");
});

test("a machine name must be unique and well formed", async () => {
  await addMachine(board, "macbook");

  expect((await board.post("/api/machines", { name: "macbook" })).status).toBe(409);
  expect((await board.post("/api/machines", { name: "MacBook" })).status).toBe(409);
  for (const name of ["", "has space", "a/b", "-lead", "x".repeat(41), 7, "server"]) {
    expect((await board.post("/api/machines", { name })).status).toBe(400);
  }
});

test("removing a machine takes it off the list, and its name can be added again", async () => {
  const first = await addMachine(board, "macbook");

  expect((await board.delete("/api/machines/macbook")).status).toBe(204);
  expect(await listMachines(board)).toEqual([]);
  expect((await board.delete("/api/machines/macbook")).status).toBe(404);

  const second = await addMachine(board, "macbook");
  expect(second.token).not.toBe(first.token);
  expect(second.machine.id).not.toBe(first.machine.id);
  expect((await runnerFetch(board, "/api/runner/heartbeat", { token: first.token })).status).toBe(401);
  expect((await runnerFetch(board, "/api/runner/heartbeat", { token: second.token })).status).toBe(200);
});

/* ===== Runner API: Bearer token + protocol ===== */

test("a heartbeat with the machine's token marks it connected and records the runner version", async () => {
  const { token } = await addMachine(board);
  clock = new Date("2026-12-17T10:00:00.000Z");

  const res = await runnerFetch(board, "/api/runner/heartbeat", { token, version: "1.2.3" });

  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    protocol: RUNNER_PROTOCOL,
    machine: { name: "macbook", connected: true, lastSeenAt: "2026-12-17T10:00:00.000Z", runnerVersion: "1.2.3" },
  });
  expect((await listMachines(board))[0]).toMatchObject({ connected: true, runnerVersion: "1.2.3" });
});

test("runner routes refuse a missing, wrong or removed token with 401", async () => {
  const { token } = await addMachine(board);

  expect((await runnerFetch(board, "/api/runner/heartbeat", { token: null })).status).toBe(401);
  expect((await runnerFetch(board, "/api/runner/heartbeat", { token: "dvm_nope" })).status).toBe(401);

  await board.delete("/api/machines/macbook");
  const res = await runnerFetch(board, "/api/runner/heartbeat", { token });
  expect(res.status).toBe(401);
  expect((await res.json()).error.kind).toBe("unauthorized");
});

test("an Agent token is not a machine token", async () => {
  const { token } = await (await board.post("/api/agents", { kind: "custom", name: "x" })).json();
  expect((await runnerFetch(board, "/api/runner/heartbeat", { token })).status).toBe(401);
});

test("a runner speaking another protocol is refused and told to update, and does not count as connected", async () => {
  const { token } = await addMachine(board);

  for (const protocol of [RUNNER_PROTOCOL + 1, null]) {
    const res = await runnerFetch(board, "/api/runner/heartbeat", { token, protocol });
    expect(res.status).toBe(426);
    const { error } = await res.json();
    expect(error.kind).toBe("protocol-mismatch");
    expect(error.protocol).toBe(RUNNER_PROTOCOL);
    expect(error.message).toContain("devboard update");
  }
  expect((await listMachines(board))[0]!.connected).toBe(false);

  // A bad token is reported before the protocol.
  expect((await runnerFetch(board, "/api/runner/heartbeat", { token: "dvm_nope", protocol: 99 })).status).toBe(401);
});

test("a machine's token can ask which machine it is without counting as connected", async () => {
  const { token } = await addMachine(board);

  const res = await runnerFetch(board, "/api/runner/me", { token, method: "GET" });

  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ protocol: RUNNER_PROTOCOL, machine: { name: "macbook", connected: false, lastSeenAt: null } });
  expect((await listMachines(board))[0]).toMatchObject({ connected: false, lastSeenAt: null });
  expect((await runnerFetch(board, "/api/runner/me", { token: "dvm_nope", method: "GET" })).status).toBe(401);
  expect((await runnerFetch(board, "/api/runner/me", { token, method: "GET", protocol: 99 })).status).toBe(426);
});

test("`devboard runner setup --no-check` writes the config without asking the board", async () => {
  const other = home();
  const res = await other.devboard(["runner", "setup", "--board", "http://127.0.0.1:1", "--token", "dvm_later", "--no-check"]);

  expect(res.code).toBe(0);
  expect(JSON.parse(readFileSync(other.paths.runnerConfigFile, "utf8"))).toEqual({ board: "http://127.0.0.1:1", token: "dvm_later" });
  expect((await other.devboard(["runner", "setup", "--board", "http://127.0.0.1:1", "--token", "dvm_x"])).code).toBe(1);
});

test("an unknown runner route still needs a token", async () => {
  const { token } = await addMachine(board);
  expect((await runnerFetch(board, "/api/runner/nope", { token: null })).status).toBe(401);
  expect((await runnerFetch(board, "/api/runner/nope", { token })).status).toBe(404);
});

test("a machine not seen for more than 60 seconds is not connected", async () => {
  const { token } = await addMachine(board);
  clock = new Date("2026-12-17T10:00:00.000Z");
  await runnerFetch(board, "/api/runner/heartbeat", { token });

  clock = new Date("2026-12-17T10:01:00.000Z");
  expect((await listMachines(board))[0]!.connected).toBe(true);

  clock = new Date("2026-12-17T10:01:00.001Z");
  expect((await listMachines(board))[0]).toMatchObject({ connected: false, lastSeenAt: "2026-12-17T10:00:00.000Z" });
});

/* ===== Live updates ===== */

test("open pages hear about a machine being added, connecting, dropping out and being removed", async () => {
  const events = await openEventStream(board);
  await events.next((m) => m.event === "ready");
  clock = new Date("2026-12-17T10:00:00.000Z");

  const { token } = await addMachine(board);
  const added = await events.next((m) => m.data.type === "machine.changed");
  expect(added.data.data).toMatchObject({ name: "macbook", connected: false });

  await runnerFetch(board, "/api/runner/heartbeat", { token });
  const connected = await events.next((m) => m.data.type === "machine.changed");
  expect(connected.data.data).toMatchObject({ name: "macbook", connected: true });

  // Time passing is not a write: the board notices by itself.
  clock = new Date("2026-12-17T10:02:00.000Z");
  const dropped = await events.next((m) => m.data.type === "machine.changed");
  expect(dropped.data.data).toMatchObject({ name: "macbook", connected: false });

  await board.delete("/api/machines/macbook");
  const removed = await events.next((m) => m.data.type === "machine.removed");
  expect(removed.data.data).toMatchObject({ name: "macbook" });
  events.close();
});

test("a machine still counts as seen after the board restarts", async () => {
  const { token } = await addMachine(board);
  await runnerFetch(board, "/api/runner/heartbeat", { token });

  await board.restart();

  expect((await listMachines(board))[0]!.connected).toBe(true);
  expect((await runnerFetch(board, "/api/runner/heartbeat", { token })).status).toBe(200);
});

/* ===== devboard machine … (server machine CLI) ===== */

test("`devboard machine add | list | remove` manage machines on the running board", async () => {
  const server = home();
  server.installBoard(Number(new URL(board.url).port));

  const added = await server.devboard(["machine", "add", "macbook"]);
  expect(added.code).toBe(0);
  const token = added.out.match(/dvm_[A-Za-z0-9_-]+/)?.[0];
  expect(token).toBeDefined();
  expect(added.out).toContain(`devboard runner setup --board ${board.url} --token ${token}`);
  expect((await runnerFetch(board, "/api/runner/heartbeat", { token })).status).toBe(200);

  const listed = await server.devboard(["machine", "list"]);
  expect(listed.code).toBe(0);
  expect(listed.out).toContain("macbook");
  expect(listed.out).toContain("ต่ออยู่");
  expect(listed.out).not.toContain(token!);

  const json = JSON.parse((await server.devboard(["machine", "list", "--json"])).out);
  expect(json.machines[0]).toMatchObject({ name: "macbook", connected: true });

  const dup = await server.devboard(["machine", "add", "macbook"]);
  expect(dup.code).toBe(1);

  const removed = await server.devboard(["machine", "remove", "macbook"]);
  expect(removed.code).toBe(0);
  expect((await runnerFetch(board, "/api/runner/heartbeat", { token })).status).toBe(401);
  expect((await server.devboard(["machine", "remove", "macbook"])).code).toBe(1);
  expect((await server.devboard(["machine"])).code).toBe(1);
});

test("`devboard machine` without an installed board says so", async () => {
  const res = await home().devboard(["machine", "list"]);
  expect(res.code).toBe(1);
  expect(res.err).toContain("install.sh");
});

/* ===== devboard runner setup / devboard runner ===== */

/** Every file under a folder, relative. */
function filesUnder(dir: string, prefix = ""): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? filesUnder(join(dir, e.name), join(prefix, e.name)) : [join(prefix, e.name)],
  );
}

test("`devboard runner setup` writes only a 0600 runner config — no database, no board service", async () => {
  const { token } = await addMachine(board);
  const other = home();

  const res = await other.devboard(["runner", "setup", "--board", board.url + "/", "--token", token]);

  expect(res.err).toBe("");
  expect(res.code).toBe(0);
  expect(res.out).toContain("macbook");
  const file = other.paths.runnerConfigFile;
  expect(filesUnder(other.home)).toEqual([file.slice(other.home.length + 1)]);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ board: board.url, token });
});

test("`devboard runner setup` refuses a token the board does not know and writes nothing", async () => {
  const other = home();
  const res = await other.devboard(["runner", "setup", "--board", board.url, "--token", "dvm_nope"]);

  expect(res.code).toBe(1);
  expect(filesUnder(other.home)).toEqual([]);

  expect((await other.devboard(["runner", "setup", "--board", "not a url", "--token", "x"])).code).toBe(1);
  expect((await other.devboard(["runner", "setup", "--board", board.url])).code).toBe(1);
  expect(filesUnder(other.home)).toEqual([]);
});

test("`devboard runner setup` keeps what later setup steps stored in the config", async () => {
  const first = await addMachine(board, "one");
  const second = await addMachine(board, "two");
  const other = home();
  await other.devboard(["runner", "setup", "--board", board.url, "--token", first.token]);

  const { readRunnerConfig, writeRunnerConfig } = await import("../src/runner/config.ts");
  writeRunnerConfig(other.paths, { ...readRunnerConfig(other.paths)!, repos: { APP: "/somewhere/app" } });
  await other.devboard(["runner", "setup", "--board", board.url, "--token", second.token]);

  const file = other.paths.runnerConfigFile;
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ board: board.url, token: second.token, repos: { APP: "/somewhere/app" } });
  expect(statSync(file).mode & 0o777).toBe(0o600);
});

test("`devboard runner` without a config says to run setup", async () => {
  const res = await home().devboard(["runner"]);
  expect(res.code).toBe(1);
  expect(res.err).toContain("devboard runner setup");
});

test("a running `devboard runner` makes its machine show as connected, and stopping it drops it", async () => {
  // (real processes and real time: allow more than the default 5 s)
  await board.stop();
  board = await startTestBoard({ machines: { offlineAfterMs: 600, sweepMs: 50 } });
  const { token } = await addMachine(board);
  const other = home();
  await other.devboard(["runner", "setup", "--board", board.url, "--token", token]);
  // Setting up is not running: the machine has still never been seen.
  expect((await listMachines(board))[0]!.lastSeenAt).toBeNull();
  const events = await openEventStream(board);

  const runner = other.spawn(["runner"], { DEVBOARD_RUNNER_HEARTBEAT_MS: "100" });

  const up = await events.next((m) => m.data.type === "machine.changed" && m.data.data.connected, 8000);
  expect(up.data.data.name).toBe("macbook");
  const [machine] = await listMachines(board);
  expect(machine).toMatchObject({ name: "macbook", connected: true });
  expect(machine!.runnerVersion).not.toBe("");
  // It keeps beating: still connected well past the offline threshold.
  await Bun.sleep(900);
  expect((await listMachines(board))[0]!.connected).toBe(true);
  expect(runner.proc.exitCode).toBeNull();

  await runner.kill();

  await events.next((m) => m.data.type === "machine.changed" && !m.data.data.connected, 8000);
  expect((await listMachines(board))[0]!.connected).toBe(false);
  events.close();
  // The runner never creates a board on its machine.
  expect(filesUnder(other.home)).toEqual([other.paths.runnerConfigFile.slice(other.home.length + 1)]);
}, 20_000);

test("a runner that cannot reach the board keeps retrying and connects once the board is up", async () => {
  const { token } = await addMachine(board);
  const port = freePort();
  const other = home();
  const { writeRunnerConfig } = await import("../src/runner/config.ts");
  writeRunnerConfig(other.paths, { board: `http://127.0.0.1:${port}`, token });

  const runner = other.spawn(["runner"], { DEVBOARD_RUNNER_HEARTBEAT_MS: "100", DEVBOARD_RUNNER_RETRY_MS: "100" });
  await eventually(async () => runner.output().includes("ต่อบอร์ดไม่ได้"));
  expect(runner.proc.exitCode).toBeNull();

  // The board comes up at that address (same database).
  await board.restart({ port });

  await eventually(async () => (await listMachines(board))[0]?.connected);
  expect(runner.proc.exitCode).toBeNull();
}, 20_000);

test("a runner whose machine was removed stays up and says why", async () => {
  const { token } = await addMachine(board);
  const other = home();
  await other.devboard(["runner", "setup", "--board", board.url, "--token", token]);
  await board.delete("/api/machines/macbook");

  const runner = other.spawn(["runner"], { DEVBOARD_RUNNER_HEARTBEAT_MS: "100", DEVBOARD_RUNNER_RETRY_MS: "100" });

  await eventually(async () => runner.output().includes("devboard runner setup"));
  await Bun.sleep(300);
  expect(runner.proc.exitCode).toBeNull();
});

/* ===== The page ===== */

test("the page bundle carries the machines section of the Agents page", async () => {
  const html = await (await board.get("/")).text();
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]!);
  const bundle = (
    await Promise.all(scripts.map(async (u) => (await board.get(new URL(u, board.url).pathname)).text()))
  ).join("\n");

  for (const text of ["data-machine-add", "/api/machines", "machine.changed", "ไม่ได้ต่อ"]) expect(bundle).toContain(text);
});
