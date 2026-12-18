import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pageBundle, startTestBoard, type TestBoard } from "./helpers.ts";
import {
  eventually,
  fakeCalls,
  makeRepo,
  releaseFakes,
  runMachine,
  writeFake,
  type Fake,
  type TestHome,
  type TestMachine,
} from "./machine-helpers.ts";

/**
 * redesign 12 — the owner controls a run from the Ticket drawer: why it cannot
 * run yet (the board's words), stopping it (here and on another เครื่อง), and
 * reading OpenCode's log. Never the real opencode: a fake that holds until the
 * test releases it; another machine is a real `devboard runner` process.
 */

let board: TestBoard;
let dir = "";
const homes: TestHome[] = [];

afterEach(async () => {
  if (dir) releaseFakes(dir);
  await Promise.all(homes.splice(0).map((h) => h.cleanup()));
  await board?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

/** A board with ระบบ POS; `server` gives the server machine a repo and its own fake opencode. */
async function setup(opts: { server?: boolean; fake?: Fake; quickOffline?: boolean } = {}) {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "devboard-run-control-")));
  const bin = join(writeFake(dir, "server", opts.fake ?? { hold: true }), "opencode");
  board = await startTestBoard({
    run: { bin, graceMs: 250, pollMs: 50, holdMs: 400 },
    ...(opts.quickOffline ? { machines: { offlineAfterMs: 600, sweepMs: 50 } } : {}),
  });
  await board.post("/api/projects", { code: "POS", name: "POS", ...(opts.server ? { repoPath: makeRepo(dir, "server-repo") } : {}) });
}

async function machine(name: string, fake: Fake = { hold: true }): Promise<TestMachine> {
  const m = await runMachine(board, dir, name, { fake });
  homes.push(m.home);
  return m;
}

const addTicket = (input: Record<string, unknown> = {}) => board.post("/api/projects/POS/tickets", { title: "งาน", ...input });
const run = (ref: string, body: Record<string, unknown> = {}) => board.post(`/api/tickets/${ref}/run`, body);
const stop = (ref: string) => board.post(`/api/tickets/${ref}/run/stop`, {});
const placement = async (ref: string) => (await board.get(`/api/tickets/${ref}/run`)).json();
const ticket = async (ref: string) => (await (await board.get(`/api/tickets/${ref}`)).json()).ticket;
const message = async (res: Response) => (await res.json()).error.message as string;
const activity = async () => (await (await board.get("/api/activity?project=POS")).json()).activity as { text: string }[];
const runState = (ref: string, state: string) =>
  eventually(async () => {
    const t = await ticket(ref);
    return t.run?.state === state && t;
  });
const said = (text: string) => JSON.stringify({ type: "text", sessionID: "x", part: { type: "text", text } }) + "\n";
const alive = (pid: number) => Bun.spawnSync(["ps", "-p", String(pid)]).exitCode === 0;
/** The pid of each call of the fake opencode `name` (its call file is named after it). */
const pids = (name: string) =>
  readdirSync(join(dir, `${name}-calls`))
    .filter((f) => /^call-\d+$/.test(f))
    .map((f) => Number(f.slice(5)));

describe("why a Ticket cannot run yet", () => {
  test("the board says it before รัน is pressed, in the words the run request would answer with", async () => {
    await setup({ server: true });
    await addTicket();
    await addTicket();
    await addTicket({ blockedBy: ["POS-1"] });
    await addTicket({ status: "draft" });
    expect(await placement("POS-2")).toMatchObject({ cannotRun: null });

    expect((await run("POS-1")).status).toBe(200);

    const other = (await placement("POS-2")).cannotRun as string;
    expect(other).toContain("รอ POS-1 จบก่อน");
    expect(other).toContain("รันทีละงานต่อระบบ");
    const refused = await run("POS-2");
    expect(refused.status).toBe(409);
    expect(await message(refused)).toBe(other);
    expect((await placement("POS-1")).cannotRun).toContain("กำลังรันอยู่");
    expect((await placement("POS-3")).cannotRun).toContain("POS-1");
    expect((await placement("POS-4")).cannotRun).toContain("draft");

    releaseFakes(dir);
    await runState("POS-1", "ended");
    expect((await placement("POS-2")).cannotRun).toBeNull();
  });

  test("the คิว carries the board's reason on each Ticket waiting to be picked", async () => {
    await setup({ server: true });
    await addTicket();
    await addTicket();
    expect((await run("POS-1")).status).toBe(200);

    const { queued } = await (await board.get("/api/queue")).json();

    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ ref: "POS-2" });
    expect(queued[0].cannotRun).toContain("รอ POS-1 จบก่อน");
  });

  test("a machine the run must go back to that is not connected is the reason", async () => {
    await setup({ quickOffline: true });
    const m = await machine("macbook", {});
    await addTicket();
    expect((await run("POS-1")).status).toBe(200);
    await runState("POS-1", "ended");
    await m.runner!.kill();

    const reason = await eventually(async () => (await placement("POS-1")).cannotRun as string | null);

    expect(reason).toContain("macbook");
    expect(reason).toBe(await message(await run("POS-1")));
  }, 20_000);
});
