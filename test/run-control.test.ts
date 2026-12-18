import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_LOG_TAIL } from "../src/core/runner-protocol.ts";
import { pageBundle, startTestBoard, type TestBoard } from "./helpers.ts";
import {
  eventually,
  fakeCalls,
  faultyBoard,
  makeRepo,
  makeTestHome,
  addMachine,
  rawMachine,
  runnerFetch,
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
let link: ReturnType<typeof faultyBoard> | null = null;

afterEach(async () => {
  if (dir) releaseFakes(dir);
  await Promise.all(homes.splice(0).map((h) => h.cleanup()));
  await link?.stop();
  link = null;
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

async function machine(name: string, fake: Fake = { hold: true }, boardUrl?: string): Promise<TestMachine> {
  const m = await runMachine(board, dir, name, { fake, boardUrl });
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

  test("several machines could take it but none is connected: that is the reason", async () => {
    await setup();
    for (const name of ["imac", "macbook"]) {
      const { token } = await addMachine(board, name);
      await runnerFetch(board, "/api/runner/repos", { token, method: "PUT", body: { repos: [{ code: "POS", repo: "" }] } });
    }
    await addTicket();

    const p = await placement("POS-1");

    expect(p).toMatchObject({ choose: true });
    expect(p.cannotRun).toContain("ไม่มีเครื่องที่ต่ออยู่");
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

describe("stopping a run", () => {
  test("on the board's machine: OpenCode stops, the run ends as stopped by the owner, and the Ticket may run again", async () => {
    await setup({ server: true });
    await addTicket();
    const first = (await (await run("POS-1")).json()).ticket.run;
    const [pid] = await eventually(async () => pids("server").length > 0 && pids("server"));
    expect(alive(pid!)).toBe(true);

    const res = await stop("POS-1");

    expect(res.status).toBe(200);
    expect((await res.json()).ticket).toMatchObject({ status: "in-progress", run: { state: "ended", note: "เจ้าของหยุดการรัน" } });
    await eventually(async () => !alive(pid!));
    expect((await activity()).some((a) => a.text.includes("หยุดการรัน POS-1"))).toBe(true);
    // It stays stopped: the process ending later does not overwrite how it ended.
    await Bun.sleep(300);
    expect((await ticket("POS-1")).run).toMatchObject({ state: "ended", note: "เจ้าของหยุดการรัน" });
    expect((await placement("POS-1")).cannotRun).toBeNull();
    const again = await run("POS-1");
    expect(again.status).toBe(200);
    expect((await again.json()).ticket.run.sessionId).toBe(first.sessionId);
  });

  test("nothing to stop: a Ticket with no run going is refused, an unknown one is not found", async () => {
    await setup({ server: true });
    await addTicket();

    const res = await stop("POS-1");

    expect(res.status).toBe(409);
    expect(await message(res)).toContain("ไม่ได้รันอยู่");
    expect((await stop("POS-9")).status).toBe(404);
  });
});

describe("stopping a run on another machine", () => {
  test("the runner hears it, stops OpenCode there, and reports the run ended as stopped", async () => {
    await setup();
    await machine("macbook");
    await addTicket();
    expect((await run("POS-1")).status).toBe(200);
    const [pid] = await eventually(async () => pids("macbook").length > 0 && pids("macbook"));

    const res = await stop("POS-1");

    expect(res.status).toBe(200);
    const asked = (await res.json()).ticket.run;
    expect(asked.state).toBe("running");
    expect(asked.stopRequestedAt).not.toBeNull();
    expect((await activity()).some((a) => a.text.includes("ส่งคำสั่งหยุด POS-1") && a.text.includes("macbook"))).toBe(true);
    expect(await runState("POS-1", "ended")).toMatchObject({ status: "in-progress", run: { machine: "macbook", note: "เจ้าของหยุดการรัน" } });
    expect(alive(pid!)).toBe(false);
    expect((await activity()).some((a) => a.text.includes("หยุดการรัน POS-1"))).toBe(true);
    expect((await placement("POS-1")).cannotRun).toBeNull();
  }, 20_000);
});

describe("stopping a run on a machine that is not connected", () => {
  async function remoteRun() {
    await setup({ quickOffline: true });
    const m = await rawMachine(board, "imac");
    await addTicket();
    const running = run("POS-1");
    const job = await m.take({ sessionId: "ses_abc", worktree: "/w", branch: "pos-1" });
    expect((await running).status).toBe(200);
    return { m, job };
  }

  test("the board ends the run itself, and the Ticket may run again", async () => {
    const { m, job } = await remoteRun();
    await runState("POS-1", "lost");

    const res = await stop("POS-1");

    expect(res.status).toBe(200);
    expect((await res.json()).ticket.run).toMatchObject({ state: "ended", note: "เจ้าของหยุดการรัน" });
    const texts = (await activity()).map((a) => a.text);
    expect(texts.some((t) => t.includes("หยุดการรัน POS-1") && t.includes("imac"))).toBe(true);
    expect((await placement("POS-1")).cannotRun).not.toContain("หยุดการรันก่อน");

    // The runner comes back and says how it ended there: the first end stays.
    await m.beat();
    expect((await m.report(job.id, "ended", { failed: true, note: "terminated" })).status).toBe(200);
    expect((await ticket("POS-1")).run).toMatchObject({ state: "ended", note: "เจ้าของหยุดการรัน" });
  });

  test("a stop the machine has not heard when it drops out: the board ends the run", async () => {
    await remoteRun();
    const asked = (await (await stop("POS-1")).json()).ticket.run;
    expect(asked).toMatchObject({ state: "running" });
    expect(asked.stopRequestedAt).not.toBeNull();

    expect(await runState("POS-1", "ended")).toMatchObject({ run: { note: "เจ้าของหยุดการรัน" } });
  });

  test("the runner that comes back still hears the stop, so OpenCode there stops too", async () => {
    const { m, job } = await remoteRun();
    await runState("POS-1", "lost");
    await stop("POS-1");

    await m.beat();
    const { stop: stops } = await (await m.send("/api/runner/jobs/next")).json();

    expect(stops).toEqual([job.id]);
    await m.report(job.id, "ended", { failed: false, note: "", stopped: true });
    expect((await (await m.send("/api/runner/jobs/next")).json()).stop).toEqual([]);
  });
});

describe("a stop and a run that ended on its own", () => {
  async function stoppedRemoteRun() {
    await setup();
    const m = await rawMachine(board, "imac");
    await addTicket();
    const running = run("POS-1");
    const job = await m.take({ sessionId: "ses_abc", worktree: "/w", branch: "pos-1" });
    expect((await running).status).toBe(200);
    expect((await stop("POS-1")).status).toBe(200);
    return { m, job };
  }

  test("a run that failed before the runner stopped it keeps its failure", async () => {
    const { m, job } = await stoppedRemoteRun();

    // The runner found OpenCode already gone: it did not stop it.
    const res = await m.report(job.id, "ended", { failed: true, note: "test ของ POS พัง" });

    expect(res.status).toBe(200);
    expect((await ticket("POS-1")).run).toMatchObject({ state: "failed", note: "test ของ POS พัง" });
    const texts = (await activity()).map((a) => a.text);
    expect(texts.some((t) => t.includes("หยุดการรัน POS-1 ตามที่เจ้าของสั่ง"))).toBe(false);
    expect(texts.some((t) => t.includes("OpenCode หยุดทำ POS-1 กลางทาง"))).toBe(true);
  });

  test("a run the runner stopped ends as stopped by the owner, whatever OpenCode said as it went", async () => {
    const { m, job } = await stoppedRemoteRun();

    const res = await m.report(job.id, "ended", { failed: true, note: "terminated", stopped: true });

    expect(res.status).toBe(200);
    expect((await ticket("POS-1")).run).toMatchObject({ state: "ended", note: "เจ้าของหยุดการรัน" });
  });
});

describe("a runner and a board of different protocols", () => {
  test("a runner talking to a board of another protocol says why in its log and keeps asking", async () => {
    // A board from before or after this one: it refuses every runner request with 426, as boards do.
    const old = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        Response.json(
          { error: { kind: "protocol-mismatch", protocol: 3, message: "ตัวรันของเครื่อง macbook ใช้ protocol คนละรุ่นกับบอร์ด (บอร์ดใช้ 3) — รัน devboard update ทั้งที่เครื่องนี้และเครื่อง server ให้เป็นเวอร์ชันเดียวกัน" } },
          { status: 426 },
        ),
    });
    const home = makeTestHome();
    homes.push(home);
    try {
      const url = `http://127.0.0.1:${old.port}`;
      expect((await home.devboard(["runner", "setup", "--board", url, "--token", "dvm_x", "--no-check"])).code).toBe(0);

      const runner = home.spawn(["runner"], { DEVBOARD_RUNNER_RETRY_MS: "100" });

      const said = await eventually(async () => runner.output().includes("devboard update") && runner.output());
      expect(said).toContain("protocol คนละรุ่น");
      expect(runner.proc.exitCode).toBeNull();
    } finally {
      await old.stop(true);
    }
  }, 20_000);
});

describe("the log of a run", () => {
  const log = async (ref: string) => board.get(`/api/tickets/${ref}/run/log`);
  const output =
    JSON.stringify({ type: "step_start", sessionID: "x" }) + "\n" +
    JSON.stringify({ type: "tool_use", sessionID: "x", part: { tool: "bash", state: { title: "bun test" } } }) + "\n" +
    said("ติดที่ test ของ POS") +
    "plain line from opencode\n";

  test("on the board's machine: OpenCode's own log, readable", async () => {
    await setup({ server: true, fake: { output } });
    await addTicket();
    expect((await log("POS-1")).status).toBe(404);
    expect((await run("POS-1")).status).toBe(200);
    await runState("POS-1", "ended");

    const res = await log("POS-1");

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ref: "POS-1", machine: "server", state: "ended" });
    expect(body.lines).toEqual(["bash · bun test", "ติดที่ test ของ POS", "plain line from opencode"]);
  });

  test("on another machine: the end of the log comes with the runner's report that the run ended", async () => {
    await setup();
    await machine("macbook", { hold: true, output });
    await addTicket();
    expect((await run("POS-1")).status).toBe(200);

    const meanwhile = await (await log("POS-1")).json();
    expect(meanwhile).toMatchObject({ machine: "macbook", state: "running", lines: [] });
    expect(meanwhile.note).toContain("macbook");

    releaseFakes(dir);
    await runState("POS-1", "ended");

    const body = await (await log("POS-1")).json();
    expect(body.lines).toContain("ติดที่ test ของ POS");
    expect(body.lines).toContain("bash · bun test");
  }, 20_000);

  test("on another machine: the runner sends readable lines, with that machine's repo, worktree and HOME taken out", async () => {
    await setup();
    link = faultyBoard(board);
    const m = await machine("macbook", { hold: true }, link.url);
    await addTicket();
    expect((await run("POS-1")).status).toBe(200);
    const [call] = await eventually(async () => fakeCalls(dir, "macbook").length > 0 && fakeCalls(dir, "macbook"));
    const worktree = call!.cwd;
    // What OpenCode printed there names that machine's own folders.
    writeFileSync(
      join(dir, "macbook-output"),
      JSON.stringify({ type: "step_start", sessionID: "x", part: { cwd: worktree } }) + "\n" +
        said(`แก้ ${worktree}/src/a.ts แล้ว`) +
        `plain ${m.repo}/README.md\n` +
        said(`ค่าอยู่ที่ ${m.home.home}/.config/pos`),
    );

    releaseFakes(dir);
    await runState("POS-1", "ended");

    const [sent] = link.sent(/\/ended$/);
    for (const path of [worktree, m.repo, m.home.home]) expect(sent).not.toContain(path);
    expect(JSON.parse(sent!).log).not.toContain("step_start");
    const body = await (await log("POS-1")).json();
    expect(body.lines).toEqual(["แก้ <worktree>/src/a.ts แล้ว", "plain <repo>/README.md", "ค่าอยู่ที่ ~/.config/pos"]);
  }, 20_000);

  test("on another machine: the runner sends at most MAX_LOG_TAIL bytes, whole lines only", async () => {
    await setup();
    link = faultyBoard(board);
    // 3-byte characters: fewer UTF-16 chars than bytes.
    const lines = Array.from({ length: 1500 }, (_, i) => `บรรทัด ${i} ${"ก".repeat(20)}`);
    await machine("macbook", { output: lines.join("\n") + "\n" }, link.url);
    await addTicket();
    expect((await run("POS-1")).status).toBe(200);
    await runState("POS-1", "ended");

    const sent = JSON.parse(link.sent(/\/ended$/)[0]!).log as string;
    expect(Buffer.byteLength(sent)).toBeLessThanOrEqual(MAX_LOG_TAIL);
    const got = sent.trim().split("\n");
    expect(got.length).toBeGreaterThan(100);
    expect(got.every((l) => lines.includes(l))).toBe(true);
    expect(got.at(-1)).toBe(lines.at(-1));
  }, 20_000);

  test("the board keeps at most MAX_LOG_TAIL bytes of a reported log, cut at a line start", async () => {
    await setup();
    const m = await rawMachine(board, "imac");
    await addTicket();
    const running = run("POS-1");
    const job = await m.take({ sessionId: "ses_abc", worktree: "/w", branch: "pos-1" });
    expect((await running).status).toBe(200);
    const lines = Array.from({ length: 1500 }, (_, i) => `บรรทัด ${i} ${"ก".repeat(20)}`);

    const res = await m.report(job.id, "ended", { failed: false, note: "", log: lines.join("\n") + "\n" });

    expect(res.status).toBe(200);
    const body = await (await log("POS-1")).json();
    expect(Buffer.byteLength(body.lines.join("\n"))).toBeLessThanOrEqual(MAX_LOG_TAIL);
    expect(body.lines.length).toBeGreaterThan(100);
    expect(body.lines.every((l: string) => lines.includes(l))).toBe(true);
    expect(body.lines.at(-1)).toBe(lines.at(-1));
  });
});

test("the page stops a run, opens its log and shows the board's reason, with no rule of its own", async () => {
  await setup();

  const { bundle } = await pageBundle(board);

  for (const text of ["/run/stop", "/run/log", "data-dw-stop", "กำลังหยุด", "หยุดการรัน"]) expect(bundle).toContain(text);
  expect(bundle).toMatch(/\.cannotRun\b/);
  // The reasons are the board's words; the page does not repeat them.
  for (const words of ["รันทีละงานต่อระบบ", "ไม่มีเครื่องที่ต่ออยู่", "ไม่ได้ต่ออยู่ — รันต่อได้เฉพาะเครื่องเดิม"]) expect(bundle).not.toContain(words);
});
