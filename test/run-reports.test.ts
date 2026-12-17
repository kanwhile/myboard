import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { eventually, fakeCalls, faultyBoard, releaseFakes, runMachine, writeFake, type TestHome } from "./machine-helpers.ts";

/**
 * What a ตัวรันประจำเครื่อง reports about a run must not get lost between the
 * machine and the board: the runner keeps its record of the run until the board
 * has given a definite answer about it, and the board never says "ok" to a
 * report it did not keep. A real `devboard runner` with a fake opencode, reaching
 * the board over a link the test can break (`faultyBoard`).
 */

let board: TestBoard;
let link: ReturnType<typeof faultyBoard> | null = null;
let dir = "";
const homes: TestHome[] = [];

afterEach(async () => {
  if (dir) releaseFakes(dir);
  await Promise.all(homes.splice(0).map((h) => h.cleanup()));
  await link?.stop();
  link = null;
  await board?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

const said = (text: string) => JSON.stringify({ type: "text", sessionID: "x", part: { type: "text", text } }) + "\n";

/** A board with ระบบ POS and one Ticket, and machine "macbook" reaching it over a link that can fail. */
async function setup(output: string, run: { startTimeoutMs?: number } = {}) {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "devboard-reports-")));
  const bin = join(writeFake(dir, "server", { hold: true }), "opencode");
  board = await startTestBoard({ run: { bin, graceMs: 250, pollMs: 50, holdMs: 400, ...run } });
  await board.post("/api/projects", { code: "POS", name: "POS" });
  await board.post("/api/projects/POS/tickets", { title: "งาน" });
  link = faultyBoard(board);
  const m = await runMachine(board, dir, "macbook", { boardUrl: link.url, fake: { hold: true, output } });
  homes.push(m.home);
  return m;
}

const ticket = async (ref: string) => (await (await board.get(`/api/tickets/${ref}`)).json()).ticket;
const runState = (ref: string, state: string) =>
  eventually(async () => {
    const t = await ticket(ref);
    return t.run?.state === state && t;
  });
const alive = (pid: number) => Bun.spawnSync(["ps", "-p", String(pid)]).exitCode === 0;

test("an end the board could not take is kept by the runner and said again until the board has it", async () => {
  const m = await setup(said("จบตอนบอร์ดไม่พร้อม"));
  expect((await board.post("/api/tickets/POS-1/run", {})).status).toBe(200);
  link!.fail(/\/ended$/, "503");

  releaseFakes(dir);

  // The board answered, but not that it has the end: the runner still holds it.
  await eventually(async () => link!.faults().length >= 2);
  expect(m.records()["POS-1"].pending).toMatchObject({ accepted: true, outcome: { failed: false, note: "จบตอนบอร์ดไม่พร้อม" } });
  expect((await ticket("POS-1")).run.state).toBe("running");

  link!.heal();

  expect(await runState("POS-1", "ended")).toMatchObject({ run: { note: "จบตอนบอร์ดไม่พร้อม" } });
  await eventually(async () => m.records()["POS-1"].pending === null);
}, 30_000);

test("a start the board took but whose answer got lost is said again, and the run goes on", async () => {
  const m = await setup(said("จบหลังคำตอบหาย"));
  link!.fail(/\/started$/, "lose-reply");

  expect((await board.post("/api/tickets/POS-1/run", {})).status).toBe(200);
  await eventually(async () => link!.faults().length >= 2);

  // The board has the run; the runner does not know yet, and must not stop OpenCode over it.
  const pending = m.records()["POS-1"].pending;
  expect(pending).toMatchObject({ accepted: false });
  expect(alive(pending.pid)).toBe(true);

  link!.heal();

  await eventually(async () => m.records()["POS-1"].pending?.accepted);
  expect(fakeCalls(dir, "macbook").length).toBe(1);
  releaseFakes(dir);
  expect(await runState("POS-1", "ended")).toMatchObject({ run: { note: "จบหลังคำตอบหาย" } });
}, 30_000);

test("a runner stopped before it heard the board's answer leaves OpenCode running, and the next runner carries on", async () => {
  const m = await setup(said("จบกับตัวรันตัวใหม่"));
  link!.fail(/\/started$/, "lose-reply");
  expect((await board.post("/api/tickets/POS-1/run", {})).status).toBe(200);
  await eventually(async () => link!.faults().length >= 1);

  await m.runner!.kill(); // SIGTERM: an ordinary stop

  const pending = m.records()["POS-1"].pending;
  expect(pending).toMatchObject({ accepted: false });
  expect(alive(pending.pid)).toBe(true);

  link!.heal();
  await m.start();

  await eventually(async () => m.records()["POS-1"].pending?.accepted);
  releaseFakes(dir);
  expect(await runState("POS-1", "ended")).toMatchObject({ run: { note: "จบกับตัวรันตัวใหม่" } });
  expect(fakeCalls(dir, "macbook").length).toBe(1);
}, 30_000);

test("a start the board gave up on is stopped once the board can say so, however long that takes", async () => {
  const m = await setup("", { startTimeoutMs: 600 });
  link!.fail(/\/started$/, "503");

  const res = await board.post("/api/tickets/POS-1/run", {});

  expect(res.status).toBe(409);
  await eventually(async () => link!.faults().length >= 1); // the runner says "started" only after it kept its record
  const pending = m.records()["POS-1"].pending;
  expect(alive(pending.pid)).toBe(true);
  link!.heal();
  await eventually(async () => m.records()["POS-1"].pending === null);
  await eventually(async () => !alive(pending.pid));
  expect((await ticket("POS-1")).run).toBeNull();
}, 30_000);

