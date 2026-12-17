import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startTestBoard, type TestBoard, type TestBoardOptions } from "./helpers.ts";
import {
  eventually,
  fakeCalls,
  listMachines,
  makeRepo as makeRepoIn,
  makeTestHome,
  rawMachine as rawMachineOn,
  releaseFakes,
  runMachine,
  writeFake,
  type TestHome,
  type TestMachine,
} from "./machine-helpers.ts";
import { openEventStream } from "./sse-helpers.ts";

/**
 * multi-machine-runs 05 — the machine that runs goes away (its runner restarts,
 * the board restarts, the machine is removed) and the board does not mistake
 * that for the run having ended.
 * As in remote-run.test.ts: a real `devboard runner` in a throwaway HOME with a
 * fake opencode first on PATH, or the test playing the runner over HTTP.
 */

let board: TestBoard;
let dir = "";
const homes: TestHome[] = [];
const strays: ReturnType<typeof Bun.spawn>[] = [];

afterEach(async () => {
  if (dir) writeFileSync(join(dir, "release"), "");
  for (const p of strays.splice(0)) p.kill();
  await Promise.all(homes.splice(0).map((h) => h.cleanup()));
  await board?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

const makeRepo = (name: string) => makeRepoIn(dir, name);
const calls = (name: string) => fakeCalls(dir, name);
const release = () => releaseFakes(dir);
const said = (text: string) => JSON.stringify({ type: "text", sessionID: "x", part: { type: "text", text } }) + "\n";
const gone = (pid: number) => eventually(async () => Bun.spawnSync(["ps", "-p", String(pid)]).exitCode !== 0);

/** A machine drops out 600 ms after its runner was last heard from; a held poll keeps it connected. */
const QUICK = { offlineAfterMs: 600, sweepMs: 50 };

/** A board with ระบบ POS; `server: true` gives the server machine its own repo and fake opencode. */
async function setup(opts: { server?: boolean; machines?: TestBoardOptions["machines"] } = {}) {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "devboard-lost-")));
  const bin = join(writeFake(dir, "server", { hold: true }), "opencode");
  board = await startTestBoard({ run: { bin, graceMs: 250, pollMs: 50, holdMs: 400 }, machines: opts.machines ?? QUICK });
  await board.post("/api/projects", { code: "POS", name: "POS", ...(opts.server ? { repoPath: makeRepo("server-repo") } : {}) });
}

/** Another machine with a real runner whose fake opencode says `output` once released; cleaned up after the test. */
async function machine(name: string, output = ""): Promise<TestMachine> {
  const m = await runMachine(board, dir, name, { fake: { hold: true, output } });
  homes.push(m.home);
  return m;
}

const rawMachine = (name: string) => rawMachineOn(board, name);

const addTicket = (input: Record<string, unknown> = {}) => board.post("/api/projects/POS/tickets", { title: "งาน", ...input });
const run = (ref: string, body: Record<string, unknown> = {}) => board.post(`/api/tickets/${ref}/run`, body);
const ticket = async (ref: string) => (await (await board.get(`/api/tickets/${ref}`)).json()).ticket;
const message = async (res: Response) => (await res.json()).error.message as string;
const runState = (ref: string, state: string, timeoutMs?: number) =>
  eventually(async () => {
    const t = await ticket(ref);
    return t.run?.state === state && t;
  }, timeoutMs);
const activity = async () => ((await (await board.get("/api/activity?project=POS")).json()).activity as { text: string }[]).map((a) => a.text);
const started = (n: number) => ({ sessionId: `ses_devboardraw${n}`, worktree: `/elsewhere/.claude/worktrees/pos-${n}`, branch: `task/pos-${n}` });
const ticketEvent = (state: string) => (m: { event: string; data: any }) => m.data?.type === "ticket.updated" && m.data.data?.run?.state === state;

describe("a run whose machine is not connected", () => {
  test("shows as lost since the machine was last heard from, and as running again when it is back", async () => {
    await setup();
    const m = await rawMachine("macbook");
    await addTicket();
    const going = run("POS-1");
    await m.take(started(1));
    expect((await (await going).json()).ticket.run).toMatchObject({ state: "running", lostSince: null });
    const events = await openEventStream(board);

    // The machine falls silent; open pages are told without asking — first about the machine, then about its run.
    await events.next((e) => e.data?.type === "machine.changed" && e.data.data.connected === false, 5000);
    await events.next(ticketEvent("lost"), 5000);
    const [seen] = await listMachines(board);
    expect(seen!.connected).toBe(false);
    expect(await ticket("POS-1")).toMatchObject({ status: "in-progress", run: { state: "lost", machine: "macbook", endedAt: null, lostSince: seen!.lastSeenAt } });

    await m.beat();

    await events.next(ticketEvent("running"), 5000);
    expect((await ticket("POS-1")).run).toMatchObject({ state: "running", lostSince: null });
    events.close();
  }, 20_000);

  test("still counts as its ระบบ running: a second Ticket cannot start on another machine", async () => {
    await setup({ server: true });
    const m = await rawMachine("macbook");
    await addTicket();
    await addTicket();
    const going = run("POS-1", { machine: "macbook" });
    await m.take(started(1));
    await going;
    await runState("POS-1", "lost");

    const second = await run("POS-2", { machine: "server" });

    expect(second.status).toBe(409);
    const why = await message(second);
    expect(why).toContain("POS-1");
    expect(why).toContain("ขาดการติดต่อ");
    expect((await ticket("POS-2")).status).toBe("queued");
    expect(calls("server")).toEqual([]);
  }, 20_000);

  test("is ended by its runner's report, and the same report again changes nothing", async () => {
    await setup();
    const m = await rawMachine("macbook");
    await addTicket();
    const going = run("POS-1");
    const job = await m.take(started(1));
    await going;
    await runState("POS-1", "lost");

    expect((await m.report(job.id, "ended", { failed: false, note: "เสร็จส่วนแรก" })).status).toBe(200);
    const first = (await ticket("POS-1")).run;
    expect(first).toMatchObject({ state: "ended", note: "เสร็จส่วนแรก", lostSince: null });
    const before = await activity();

    expect((await m.report(job.id, "ended", { failed: true, note: "อีกครั้ง" })).status).toBe(200);

    expect((await ticket("POS-1")).run).toEqual(first);
    expect(await activity()).toEqual(before);
  }, 20_000);
});

describe("the runner restarts in the middle of a run", () => {
  test("OpenCode goes on, the run is lost meanwhile, and the new runner watches it to the end", async () => {
    await setup();
    const m = await machine("macbook", said("ทำต่อจนจบ"));
    await addTicket();
    const first = (await (await run("POS-1")).json()).ticket.run;
    await eventually(async () => calls("macbook").length === 1);

    await m.crash();
    await runState("POS-1", "lost");
    await m.start();

    expect((await ticket("POS-1")).run).toMatchObject({ state: "running", sessionId: first.sessionId, lostSince: null });
    // It is still the same process: nothing was started again, and it is not taken for ended.
    await Bun.sleep(400);
    expect((await ticket("POS-1")).run.state).toBe("running");
    expect(calls("macbook").length).toBe(1);
    const status = JSON.parse((await m.home.devboard(["status", "--json"])).out);
    expect(status.runs.map((r: any) => r.ref)).toEqual(["POS-1"]);

    release();

    expect(await runState("POS-1", "ended")).toMatchObject({ status: "in-progress", run: { note: "ทำต่อจนจบ", machine: "macbook" } });
    await eventually(async () => m.records()["POS-1"].pending === null);
    expect(calls("macbook").length).toBe(1);
  }, 30_000);

  test("a run that ended while no runner was up is reported by the next one", async () => {
    await setup();
    const m = await machine("macbook", said("จบตอนไม่มีใครดู"));
    await addTicket();
    await run("POS-1");
    await eventually(async () => calls("macbook").length === 1);
    await m.crash();
    release();
    await gone(m.records()["POS-1"].pending.pid);
    expect((await runState("POS-1", "lost")).run.endedAt).toBeNull();

    await m.start();

    expect(await runState("POS-1", "ended")).toMatchObject({ run: { note: "จบตอนไม่มีใครดู" } });
  }, 30_000);

  test("a pid that now belongs to some other process is not taken for the run", async () => {
    await setup();
    const m = await machine("macbook", said("จบแล้ว"));
    await addTicket();
    await run("POS-1");
    await eventually(async () => calls("macbook").length === 1);
    await m.crash();
    const records = m.records();
    release();
    await gone(records["POS-1"].pending.pid);
    // The system hands the pid to something unrelated that lives on.
    const other = Bun.spawn(["sleep", "60"]);
    strays.push(other);
    records["POS-1"].pending.pid = other.pid;
    m.writeRecords(records);

    await m.start();

    expect(await runState("POS-1", "ended")).toMatchObject({ run: { note: "จบแล้ว" } });
    expect(other.exitCode).toBeNull();
  }, 30_000);

  test("a runner that died before it knew the board took the start says it again and carries on", async () => {
    await setup();
    const m = await machine("macbook", said("จบหลังถามซ้ำ"));
    await addTicket();
    await run("POS-1");
    await eventually(async () => calls("macbook").length === 1);
    await m.crash();
    const records = m.records();
    records["POS-1"].pending.accepted = false;
    m.writeRecords(records);

    await m.start();

    await eventually(async () => m.records()["POS-1"].pending.accepted);
    expect((await ticket("POS-1")).run.state).toBe("running");
    release();
    expect(await runState("POS-1", "ended")).toMatchObject({ run: { note: "จบหลังถามซ้ำ" } });
  }, 30_000);

  test("a start the board never took is stopped by the next runner", async () => {
    await setup();
    const m = await machine("macbook");
    await addTicket();
    await run("POS-1");
    await eventually(async () => calls("macbook").length === 1);
    await m.crash();
    const records = m.records();
    const { pid } = records["POS-1"].pending;
    Object.assign(records["POS-1"].pending, { accepted: false, jobId: "a-job-the-board-gave-up-on" });
    m.writeRecords(records);

    await m.start();

    await gone(pid);
    await eventually(async () => m.records()["POS-1"].pending === null);
  }, 30_000);
});

describe("the board goes away in the middle of a run", () => {
  test("a run that ended while the board was off is reported when the board is back", async () => {
    await setup();
    const m = await machine("macbook", said("จบตอนบอร์ดปิด"));
    await addTicket();
    await run("POS-1");
    await eventually(async () => calls("macbook").length === 1);
    const port = Number(new URL(board.url).port);

    await board.restart({
      port,
      down: async () => {
        release();
        // The runner knows how it ended and has nobody to tell.
        await eventually(async () => m.records()["POS-1"].pending.outcome);
        await Bun.sleep(300);
      },
    });

    expect(await runState("POS-1", "ended")).toMatchObject({ status: "in-progress", run: { note: "จบตอนบอร์ดปิด", machine: "macbook" } });
    await eventually(async () => m.records()["POS-1"].pending === null);
    expect((await activity()).some((a) => a.includes("POS-1") && a.includes("หยุด"))).toBe(true);
  }, 30_000);

  test("a run still going when the board comes back is running again once its machine reconnects", async () => {
    await setup();
    await machine("macbook", said("จบหลังบอร์ดกลับมา"));
    await addTicket();
    await run("POS-1");
    await eventually(async () => calls("macbook").length === 1);
    const port = Number(new URL(board.url).port);

    await board.restart({ port, down: () => Bun.sleep(800) });

    await runState("POS-1", "running");
    release();
    expect(await runState("POS-1", "ended")).toMatchObject({ run: { note: "จบหลังบอร์ดกลับมา" } });
  }, 30_000);
});

describe("removing a machine in the middle of a run", () => {
  test("closes the run as failed with the reason, and the Ticket runs afresh on another machine", async () => {
    await setup({ server: true });
    const m = await rawMachine("macbook");
    await addTicket();
    const going = run("POS-1", { machine: "macbook" });
    const job = await m.take(started(1));
    const first = (await (await going).json()).ticket.run;
    const events = await openEventStream(board);

    expect((await board.delete("/api/machines/macbook")).status).toBe(204);

    const closed = await ticket("POS-1");
    expect(closed).toMatchObject({ status: "in-progress", run: { state: "failed", machine: "macbook", lostSince: null } });
    expect(closed.run.note).toContain("เครื่องถูกถอด");
    expect(closed.run.endedAt).not.toBeNull();
    expect((await activity()).some((a) => a.includes("POS-1") && a.includes("เครื่องถูกถอด"))).toBe(true);
    await events.next(ticketEvent("failed"));
    events.close();
    // Whatever the removed machine says later counts for nothing.
    expect((await m.report(job.id, "ended", { failed: false, note: "จบดี" })).status).toBe(401);
    expect((await ticket("POS-1")).run).toEqual(closed.run);

    const again = await run("POS-1");

    expect(again.status).toBe(200);
    const next = (await again.json()).ticket.run;
    expect(next).toMatchObject({ state: "running", machine: "server" });
    expect(next.sessionId).not.toBe(first.sessionId);
    expect(next.worktree).not.toBe(first.worktree);
    const [call] = await eventually(async () => calls("server").length === 1 && calls("server"));
    expect(call!.argv.slice(0, 3)).toEqual(["run", "--session", next.sessionId]);
  }, 20_000);

  test("a lost run is closed the same way, and the ระบบ is free for another Ticket", async () => {
    await setup({ server: true });
    const m = await rawMachine("macbook");
    await addTicket();
    await addTicket();
    const going = run("POS-1", { machine: "macbook" });
    await m.take(started(1));
    await going;
    await runState("POS-1", "lost");

    await board.delete("/api/machines/macbook");

    expect((await ticket("POS-1")).run.state).toBe("failed");
    expect((await run("POS-2")).status).toBe(200);
  }, 20_000);

  test("a run waiting for that machine to start is called off", async () => {
    await setup();
    const m = await rawMachine("macbook");
    await addTicket();
    const going = run("POS-1");
    const job = await eventually(m.poll);
    expect(job.ref).toBe("POS-1");

    await board.delete("/api/machines/macbook");

    const res = await going;
    expect(res.status).toBe(409);
    expect(await message(res)).toContain("ถูกถอด");
    expect((await ticket("POS-1")).status).toBe("queued");
  }, 20_000);
});

describe("`devboard machine remove`", () => {
  /** The server machine's CLI, pointed at the test board. */
  function serverCli() {
    const server = makeTestHome();
    homes.push(server);
    server.installBoard(Number(new URL(board.url).port));
    return server;
  }

  test("does not remove a machine with a run still open unless the owner agrees, and says what will not follow", async () => {
    await setup();
    const m = await rawMachine("macbook");
    await addTicket();
    const going = run("POS-1");
    await m.take(started(1));
    await going;
    const server = serverCli();

    // No terminal to ask in and no --yes: nothing happens.
    const refused = await server.devboard(["machine", "remove", "macbook"]);

    expect(refused.code).toBe(1);
    expect(refused.err).toContain("POS-1");
    expect(refused.err).toContain("งานที่ยังไม่ push บนเครื่องนั้นจะไม่ตามมา");
    expect(refused.err).toContain("--yes");
    expect((await listMachines(board)).map((x) => x.name)).toEqual(["macbook"]);
    expect((await ticket("POS-1")).run.state).toBe("running");

    const agreed = await server.devboard(["machine", "remove", "macbook", "--yes"]);

    expect(agreed.code).toBe(0);
    expect(await listMachines(board)).toEqual([]);
    expect((await ticket("POS-1")).run).toMatchObject({ state: "failed" });
  }, 20_000);

  test("removes a machine with nothing running without asking", async () => {
    await setup();
    const m = await rawMachine("macbook");
    await addTicket();
    const going = run("POS-1");
    const job = await m.take(started(1));
    await going;
    await m.report(job.id, "ended", { failed: false, note: "" });

    const removed = await serverCli().devboard(["machine", "remove", "macbook"]);

    expect(removed.code).toBe(0);
    expect(await listMachines(board)).toEqual([]);
  }, 20_000);
});

test("the page bundle shows a lost run and warns about unpushed work when a machine is removed", async () => {
  await setup();
  const html = await (await board.get("/")).text();
  const bundle = (
    await Promise.all([...html.matchAll(/src="([^"]+\.js)"/g)].map(async (m) => (await board.get(m[1]!)).text()))
  ).join("\n");
  for (const text of ["ขาดการติดต่อกับ", "lostSince", "งานที่ยังไม่ push บนเครื่องนั้นจะไม่ตามมา"]) expect(bundle).toContain(text);
});

