import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pageBundle, startTestBoard, type TestBoard, type TestBoardOptions } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";
import {
  addMachine,
  eventually,
  fakeCalls,
  git,
  listMachines,
  makeRepo as makeRepoIn,
  rawMachine as rawMachineOn,
  releaseFakes,
  runMachine,
  runnerFetch,
  writeFake as writeFakeIn,
  type Fake,
  type TestHome,
  type TestMachine,
  type TestMachineOptions,
} from "./machine-helpers.ts";

/**
 * multi-machine-runs 04 — "รัน" on another machine.
 * Two kinds of test: a real `devboard runner` process in a throwaway HOME with
 * a fake opencode (never the real one), and a hand-rolled runner speaking the
 * protocol over HTTP for what a well-behaved runner would never do.
 */

let board: TestBoard;
let dir = "";
const homes: TestHome[] = [];

afterEach(async () => {
  if (dir) writeFileSync(join(dir, "release"), "");
  await Promise.all(homes.splice(0).map((h) => h.cleanup()));
  await board?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

const makeRepo = (name: string) => makeRepoIn(dir, name);
const writeFake = (name: string, fake: Fake = {}) => writeFakeIn(dir, name, fake);
const calls = (name: string) => fakeCalls(dir, name);
const release = () => releaseFakes(dir);
const event = (type: string, extra: object) => JSON.stringify({ type, sessionID: "x", ...extra }) + "\n";

/** A board with ระบบ POS; `server: true` gives the server machine its own repo and fake opencode. */
async function setup(opts: { server?: boolean; run?: NonNullable<TestBoardOptions["run"]>; machines?: TestBoardOptions["machines"] } = {}) {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "devboard-remote-run-")));
  const bin = join(writeFake("server", { hold: true }), "opencode");
  board = await startTestBoard({ run: { bin, graceMs: 250, pollMs: 50, holdMs: 400, ...opts.run }, machines: opts.machines });
  await board.post("/api/projects", { code: "POS", name: "POS", ...(opts.server ? { repoPath: makeRepo("server-repo") } : {}) });
}

/** Another machine with a real runner (see `runMachine`); cleaned up after the test. */
async function machine(name: string, opts: TestMachineOptions = {}): Promise<TestMachine> {
  const m = await runMachine(board, dir, name, opts);
  homes.push(m.home);
  return m;
}

const rawMachine = (name: string) => rawMachineOn(board, name);

const addTicket = (input: Record<string, unknown> = {}) => board.post("/api/projects/POS/tickets", { title: "งาน", ...input });
const run = (ref: string, body: Record<string, unknown> = {}) => board.post(`/api/tickets/${ref}/run`, body);
const ticket = async (ref: string) => (await (await board.get(`/api/tickets/${ref}`)).json()).ticket;
const message = async (res: Response) => (await res.json()).error.message as string;
const ended = (ref: string) =>
  eventually(async () => {
    const t = await ticket(ref);
    return t.run && t.run.state !== "running" && t;
  });
const started = { sessionId: "ses_devboardabc", worktree: "/somewhere/else/.claude/worktrees/pos-1", branch: "task/pos-1" };

describe("devboard runner repo", () => {
  test("add keeps the path on the machine and tells the board only the ระบบ and owner/repo", async () => {
    await setup();
    const m = await machine("macbook", { declare: false, start: false });
    git(m.repo, "remote", "add", "origin", "git@github.com:Acme/Inv-POS.git");

    const added = await m.home.devboard(["runner", "repo", "add", "pos", m.repo + "/"]);
    expect(added.err).toBe("");
    expect(added.code).toBe(0);

    const config = JSON.parse(readFileSync(m.home.paths.runnerConfigFile, "utf8"));
    expect(config).toEqual({ board: board.url, token: m.token, repos: { POS: m.repo } });
    const machinesJson = await (await board.get("/api/machines")).text();
    expect(JSON.parse(machinesJson).machines[0]).toMatchObject({ name: "macbook", projects: [{ code: "POS", repo: "acme/inv-pos" }] });
    expect(machinesJson).not.toContain(m.repo);
    // Declaring a repo is not being connected.
    expect(JSON.parse(machinesJson).machines[0].connected).toBe(false);

    const listed = await m.home.devboard(["runner", "repo", "list"]);
    expect(listed.out).toContain("POS");
    expect(listed.out).toContain(m.repo);

    expect((await m.home.devboard(["runner", "repo", "remove", "POS"])).code).toBe(0);
    expect(JSON.parse(readFileSync(m.home.paths.runnerConfigFile, "utf8")).repos).toEqual({});
    expect((await listMachines(board))[0]!.projects).toEqual([]);
  });

  test("refuses a folder that is not a git repo and a ระบบ the board does not have, and writes nothing", async () => {
    await setup();
    const m = await machine("macbook", { declare: false, start: false });
    const before = readFileSync(m.home.paths.runnerConfigFile, "utf8");

    const notRepo = await m.home.devboard(["runner", "repo", "add", "POS", dir]);
    expect(notRepo.code).toBe(1);
    const unknown = await m.home.devboard(["runner", "repo", "add", "NOPE", m.repo]);
    expect(unknown.code).toBe(1);
    expect(unknown.err).toContain("NOPE");
    expect((await m.home.devboard(["runner", "repo", "add", "POS"])).code).toBe(1);

    expect(readFileSync(m.home.paths.runnerConfigFile, "utf8")).toBe(before);
    expect((await listMachines(board))[0]!.projects).toEqual([]);
  });

  test("a machine added again under the same name gets its repos back when its runner connects", async () => {
    await setup();
    const m = await machine("macbook", { start: false });
    await board.delete("/api/machines/macbook");
    const again = await addMachine(board, "macbook");
    expect(again.machine.projects).toEqual([]);
    await m.home.devboard(["runner", "setup", "--board", board.url, "--token", again.token]);

    await m.start();

    expect((await listMachines(board))[0]!.projects).toEqual([{ code: "POS", repo: "" }]);
  }, 20_000);
});

describe("running on another machine", () => {
  test("OpenCode starts in a worktree of that machine's repo and the Ticket says where and how it ended", async () => {
    await setup();
    const m = await machine("macbook", { fake: { hold: true, output: event("text", { part: { type: "text", text: "ติดที่ test" } }) } });
    await addTicket();

    const res = await run("POS-1");

    expect(res.status).toBe(200);
    const t = (await res.json()).ticket;
    const worktree = join(m.repo, ".claude/worktrees/pos-1");
    expect(t).toMatchObject({ status: "in-progress", by: "opencode", branch: "task/pos-1", worktree, step: "worktree" });
    expect(t.run).toMatchObject({ state: "running", machine: "macbook", worktree, endedAt: null });
    const call = await eventually(async () => calls("macbook")[0]);
    expect(call!.cwd).toBe(worktree);
    expect(call!.argv.slice(0, 3)).toEqual(["run", "--session", t.run.sessionId]);
    expect(call!.argv.at(-1)).toContain("POS-1");
    expect(git(worktree, "branch", "--show-current")).toBe("task/pos-1");
    const { activity } = await (await board.get("/api/activity?project=POS")).json();
    expect(activity.some((a: any) => a.text.includes("รัน POS-1") && a.text.includes("macbook"))).toBe(true);
    // The machine keeps its own log; the board's data folder has none.
    expect(readdirSync(join(m.home.paths.dataDir, "runs")).length).toBe(1);

    release();

    expect(await ended("POS-1")).toMatchObject({ status: "in-progress", run: { state: "ended", machine: "macbook", note: "ติดที่ test" } });
  }, 20_000);

  test("running it again continues on the same machine, in the same session and worktree", async () => {
    await setup({ server: true });
    await machine("macbook");
    await addTicket();
    const first = (await (await run("POS-1", { machine: "macbook" })).json()).ticket.run;
    release();
    await ended("POS-1");

    const elsewhere = await run("POS-1", { machine: "server" });
    expect(elsewhere.status).toBe(409);
    expect(await message(elsewhere)).toContain("macbook");

    const again = await run("POS-1");
    expect(again.status).toBe(200);
    expect((await again.json()).ticket.run).toMatchObject({ machine: "macbook", sessionId: first.sessionId, state: "running" });
    const [a, b] = await eventually(async () => calls("macbook").length === 2 && calls("macbook"));
    expect(b!.cwd).toBe(a!.cwd);
    expect(b!.argv.slice(0, 3)).toEqual(["run", "--session", first.sessionId]);
    expect(calls("server")).toEqual([]);
  }, 20_000);

  test("when OpenCode fails straight away the Ticket stays in the queue with the reason", async () => {
    await setup();
    await machine("macbook", { fake: { exit: 1, output: event("error", { error: { message: "Model unavailable" } }) }, graceMs: 4000 });
    await addTicket();

    const res = await run("POS-1");

    expect(res.status).toBe(409);
    const reason = await message(res);
    expect(reason).toContain("Model unavailable");
    expect(reason).toContain("macbook");
    expect(await ticket("POS-1")).toMatchObject({ status: "queued", run: null });
    // Nothing is left waiting: the next press starts over.
    expect((await run("POS-1")).status).toBe(409);
  }, 20_000);

  test("a machine whose OpenCode is not connected to this board does not take the run", async () => {
    await setup();
    const m = await machine("macbook", { connect: false });
    await addTicket();

    const res = await run("POS-1");

    expect(res.status).toBe(409);
    expect(await message(res)).toContain("devboard connect opencode");
    expect((await ticket("POS-1")).status).toBe("queued");
    expect(calls("macbook")).toEqual([]);
    expect(existsSync(join(m.repo, ".claude"))).toBe(false);
  }, 20_000);

  test("a run the board gave up waiting for is stopped on the machine, and nothing is left pending", async () => {
    await setup({ run: { startTimeoutMs: 500 } });
    const m = await machine("macbook", { graceMs: 1500 });
    await addTicket();

    const res = await run("POS-1");

    expect(res.status).toBe(409);
    // OpenCode had started; the runner hears "too late" and stops it.
    const pid = await eventually(async () => readdirSync(join(dir, "macbook-calls")).map((f) => /^call-(\d+)$/.exec(f)?.[1]).find(Boolean));
    await eventually(async () => Bun.spawnSync(["ps", "-p", pid!]).exitCode !== 0);
    expect(await ticket("POS-1")).toMatchObject({ status: "queued", run: null });
    const state = JSON.parse(readFileSync(join(m.home.paths.dataDir, "runner-runs.json"), "utf8"));
    expect(state.runs["POS-1"].pending).toBeNull();
  }, 20_000);

  test("a session the machine has no record of is not continued: the run starts a fresh one", async () => {
    await setup();
    const m = await machine("macbook");
    await addTicket();
    const first = (await (await run("POS-1")).json()).ticket.run;
    release();
    await ended("POS-1");
    await eventually(async () => JSON.parse(readFileSync(join(m.home.paths.dataDir, "runner-runs.json"), "utf8")).runs["POS-1"].pending === null);
    rmSync(join(m.home.paths.dataDir, "runner-runs.json"));

    const again = await run("POS-1");

    expect(again.status).toBe(200);
    const second = (await again.json()).ticket.run;
    expect(second.sessionId).toMatch(/^ses_/);
    expect(second.sessionId).not.toBe(first.sessionId);
  }, 20_000);

  test("the board restarting in the middle does not end the run; it ends when the runner says so", async () => {
    await setup({ run: { pollMs: 30 } });
    await machine("macbook", { fake: { hold: true, output: "boom\n", exit: 3 } });
    await addTicket();
    expect((await run("POS-1")).status).toBe(200);

    await board.restart({ port: Number(new URL(board.url).port) });
    await Bun.sleep(300); // several rounds of the board's own process watcher

    expect((await ticket("POS-1")).run).toMatchObject({ state: "running", machine: "macbook" });
    expect((await run("POS-1")).status).toBe(409);

    release();

    expect((await ended("POS-1")).run).toMatchObject({ state: "failed", note: "boom", machine: "macbook" });
  }, 20_000);
});

describe("choosing the machine", () => {
  test("with one machine able to run the ระบบ it goes there; with several the owner must say which", async () => {
    await setup({ server: true });
    const a = await rawMachine("macbook");
    await addTicket();
    await addTicket();

    const unsaid = await run("POS-1");
    expect(unsaid.status).toBe(400);
    expect(await message(unsaid)).toContain("server, macbook");
    const nobody = await run("POS-1", { machine: "nope" });
    expect(nobody.status).toBe(400);

    const there = run("POS-1", { machine: "macbook" });
    const job = await a.poll();
    expect(job.ref).toBe("POS-1");
    // One run per ระบบ counts every machine, also while the first is still starting.
    expect((await run("POS-2", { machine: "server" })).status).toBe(409);
    expect((await a.report(job.id, "started", started)).status).toBe(200);
    expect((await (await there).json()).ticket.run.machine).toBe("macbook");
    expect((await run("POS-2", { machine: "server" })).status).toBe(409);

    expect((await a.report(job.id, "ended", { failed: false, note: "" })).status).toBe(200);
    const onServer = await run("POS-2", { machine: "server" });
    expect(onServer.status).toBe(200);
    expect((await onServer.json()).ticket.run.machine).toBe("server");
  });

  test("refuses a machine that is not connected or has not declared the ระบบ, at once", async () => {
    await setup({ server: true, run: { startTimeoutMs: 60_000 } });
    await addMachine(board, "idle");
    const { token } = await addMachine(board, "asleep");
    await runnerFetch(board, "/api/runner/repos", { token, method: "PUT", body: { repos: [{ code: "POS", repo: "" }] } });
    await addTicket();

    const undeclared = await run("POS-1", { machine: "idle" });
    expect(undeclared.status).toBe(409);
    expect(await message(undeclared)).toContain("devboard runner repo add POS");
    const asleep = await run("POS-1", { machine: "asleep" });
    expect(asleep.status).toBe(409);
    expect(await message(asleep)).toContain("ไม่ได้ต่ออยู่");
    expect((await ticket("POS-1")).status).toBe("queued");
  });

  test("the old rules still hold: drafts and blocked Tickets do not run anywhere", async () => {
    await setup();
    await rawMachine("macbook");
    await addTicket({ status: "draft" });
    await addTicket({ blockedBy: ["POS-1"] });
    expect((await run("POS-1")).status).toBe(409);
    expect((await run("POS-2")).status).toBe(409);
  });

  test("a PR to fix may run on any machine, and the job is data only", async () => {
    await setup({ server: true });
    const serverRepo = (await (await board.get("/api/projects/POS")).json()).project.repoPath;
    const a = await rawMachine("macbook");
    const { token } = await connectAgent(board);
    await addTicket();
    // First run on the server, then the Agent opens a PR and the owner sends it back.
    const first = (await (await run("POS-1", { machine: "server" })).json()).ticket;
    expect(first.run.machine).toBe("server");
    release();
    await ended("POS-1");
    await callTool(board, token, "report_card", { ref: "POS-1", branch: "slice/7-scan", step: "ci" });
    await callTool(board, token, "set_card_pr", { ref: "POS-1", number: 7, state: "OPEN" });
    await callTool(board, token, "set_card_status", { ref: "POS-1", status: "in-review" });
    const { requests } = await (await board.get("/api/requests?status=open")).json();
    await board.post(`/api/requests/${requests[0].id}/resolve`, { changes: "เพิ่ม test" });

    const fixing = run("POS-1", { machine: "macbook" });
    const job = await a.poll();

    expect(Object.keys(job).sort()).toEqual(["branch", "id", "pr", "previousSessionId", "project", "ref", "title"]);
    expect(job).toMatchObject({ project: "POS", ref: "POS-1", title: "งาน", branch: "slice/7-scan", pr: { number: 7 }, previousSessionId: null });
    // Nothing of the server's own repo, worktree or session goes to another machine.
    expect(JSON.stringify(job)).not.toContain(serverRepo);
    expect(JSON.stringify(job)).not.toContain(first.run.sessionId);
    expect((await a.report(job.id, "started", { ...started, branch: "slice/7-scan" })).status).toBe(200);
    expect((await (await fixing).json()).ticket).toMatchObject({ status: "in-progress", run: { machine: "macbook" } });
  });

  // multi-machine-runs 06 — no machine is the PR's home: its branch is on origin.
  test("a PR with conflicts is repaired on a machine the Ticket never ran on: its branch from origin, a new session", async () => {
    await setup();
    const a = await rawMachine("macbook");
    const b = await machine("mini");
    // origin has the PR's branch; mini's own clone has never seen it.
    const origin = join(dir, "origin.git");
    git(dir, "clone", "-q", "--bare", b.repo, origin);
    git(b.repo, "remote", "add", "origin", origin);
    const elsewhere = join(dir, "elsewhere");
    git(dir, "clone", "-q", origin, elsewhere);
    git(elsewhere, "checkout", "-q", "-b", "slice/7-scan");
    writeFileSync(join(elsewhere, "scan.txt"), "scan");
    git(elsewhere, "add", ".");
    git(elsewhere, "commit", "-qm", "scan");
    git(elsewhere, "push", "-q", "origin", "slice/7-scan");
    const pushed = git(elsewhere, "rev-parse", "HEAD");

    const { token } = await connectAgent(board);
    await addTicket();
    const first = run("POS-1", { machine: "macbook" });
    const job = await a.poll();
    await a.report(job.id, "started", started);
    await first;
    await a.report(job.id, "ended", { failed: false, note: "" });
    await callTool(board, token, "report_card", { ref: "POS-1", branch: "slice/7-scan", step: "ci" });
    await callTool(board, token, "set_card_pr", { ref: "POS-1", number: 7, state: "OPEN" });
    await callTool(board, token, "set_card_status", { ref: "POS-1", status: "in-review" });
    await callTool(board, token, "set_card_pr", { ref: "POS-1", number: 7, state: "DIRTY" });

    // In review, so not held by the machine of its last run — but with two machines the owner says which.
    expect((await run("POS-1")).status).toBe(400);
    const res = await run("POS-1", { machine: "mini" });
    const body = await res.json();
    expect(body.error?.message).toBeUndefined();
    const t = body.ticket;
    const worktree = join(b.repo, ".claude/worktrees/pos-1");
    expect(t).toMatchObject({ status: "in-progress", run: { machine: "mini", state: "running", worktree } });
    expect(t.run.sessionId).not.toBe(started.sessionId);
    expect(git(worktree, "branch", "--show-current")).toBe("slice/7-scan");
    expect(git(worktree, "rev-parse", "HEAD")).toBe(pushed);
    const call = await eventually(async () => calls("mini")[0]);
    expect(call!.cwd).toBe(worktree);
    expect(call!.argv.slice(0, 3)).toEqual(["run", "--session", t.run.sessionId]);
    expect(call!.argv.at(-1)).toContain("slice/7-scan");
  });

  // staging-uat 03 — the merged PR's work is on origin's main; the fix after UAT starts over from there.
  test("a fix after UAT on staging is a new round on any machine: a new branch from origin's main, a new session", async () => {
    await setup({ server: true });
    await board.patch("/api/projects/POS", { links: { staging: "https://staging.pos.example" } });
    const b = await machine("mini", { fake: { hold: true } });
    const origin = join(dir, "origin.git");
    git(dir, "clone", "-q", "--bare", b.repo, origin);
    git(b.repo, "remote", "add", "origin", origin);

    const { token } = await connectAgent(board);
    await addTicket();
    const first = (await (await run("POS-1", { machine: "server" })).json()).ticket;
    release();
    await ended("POS-1");
    rmSync(join(dir, "release"));
    await callTool(board, token, "set_card_pr", { ref: "POS-1", number: 7, state: "OPEN" });
    await callTool(board, token, "set_card_status", { ref: "POS-1", status: "in-review" });
    const todo = async (source: string) =>
      (await (await board.get("/api/requests?status=open")).json()).requests.find((r: any) => r.source === source);
    await board.post(`/api/requests/${(await todo("review-pr")).id}/resolve`, {});
    await board.post(`/api/requests/${(await todo("uat")).id}/resolve`, { changes: "ยังไม่ตัดสต็อก" });

    // Not held by the server, where it last ran: with two machines the owner says which.
    expect((await run("POS-1")).status).toBe(400);
    const t = (await (await run("POS-1", { machine: "mini" })).json()).ticket;
    const worktree = join(b.repo, ".claude/worktrees/pos-1-uat1");
    expect(t).toMatchObject({ status: "in-progress", branch: "task/pos-1-uat1", step: "worktree", run: { machine: "mini", worktree } });
    expect(t.run.sessionId).not.toBe(first.run.sessionId);
    expect(git(worktree, "rev-parse", "HEAD")).toBe(git(b.repo, "rev-parse", "origin/main"));
    const call = await eventually(async () => calls("mini")[0]);
    expect(call!.cwd).toBe(worktree);
    expect(call!.argv.at(-1)).toContain("เปิด PR ใหม่");

    // Cut short: the next run goes on with it there.
    release();
    await ended("POS-1");
    const again = (await (await run("POS-1")).json()).ticket;
    expect(again).toMatchObject({ branch: "task/pos-1-uat1", run: { machine: "mini", worktree, sessionId: t.run.sessionId } });
  }, 20_000);

  test("a fix round whose new PR is linked goes on on its branch, worktree and session when run again", async () => {
    await setup();
    await board.patch("/api/projects/POS", { links: { staging: "https://staging.pos.example" } });
    const b = await machine("mini", { fake: { hold: true } });
    git(dir, "clone", "-q", "--bare", b.repo, join(dir, "origin.git"));
    git(b.repo, "remote", "add", "origin", join(dir, "origin.git"));
    const { token } = await connectAgent(board);
    await addTicket();
    await run("POS-1");
    release();
    await ended("POS-1");
    rmSync(join(dir, "release"));
    const todo = async (source: string) =>
      (await (await board.get("/api/requests?status=open")).json()).requests.find((r: any) => r.source === source);
    await callTool(board, token, "set_card_pr", { ref: "POS-1", number: 7, state: "OPEN" });
    await callTool(board, token, "set_card_status", { ref: "POS-1", status: "in-review" });
    await board.post(`/api/requests/${(await todo("review-pr")).id}/resolve`, {});
    await board.post(`/api/requests/${(await todo("uat")).id}/resolve`, { changes: "ยังไม่ตัดสต็อก" });

    const fix = (await (await run("POS-1")).json()).ticket;
    const worktree = join(b.repo, ".claude/worktrees/pos-1-uat1");
    expect(fix).toMatchObject({ branch: "task/pos-1-uat1", run: { worktree } });
    // The Agent opened PR #8 but the run ended before it asked for review.
    await callTool(board, token, "set_card_pr", { ref: "POS-1", number: 8, state: "OPEN" });
    release();
    await ended("POS-1");

    const again = (await (await run("POS-1")).json()).ticket;
    expect(again).toMatchObject({ branch: "task/pos-1-uat1", run: { machine: "mini", worktree, sessionId: fix.run.sessionId } });
    expect(git(worktree, "branch", "--show-current")).toBe("task/pos-1-uat1");
  }, 20_000);

  test("a Ticket in progress whose machine was removed may go on elsewhere", async () => {
    await setup({ server: true });
    const a = await rawMachine("macbook");
    await addTicket();
    const there = run("POS-1", { machine: "macbook" });
    const job = await a.poll();
    await a.report(job.id, "started", started);
    await there;
    await a.report(job.id, "ended", { failed: false, note: "" });

    await board.delete("/api/machines/macbook");

    const res = await run("POS-1");
    expect(res.status).toBe(200);
    expect((await res.json()).ticket.run.machine).toBe("server");
  });
});

describe("where the next run of a Ticket goes", () => {
  const where = async (ref: string) => (await (await board.get(`/api/tickets/${ref}/run`)).json()) as { project: string; pinned: string | null; choose: boolean; targets: { name: string; connected: boolean }[]; cannotRun: string | null };

  test("the board says which machines can take it and whether the owner has to choose", async () => {
    await setup({ server: true });
    await addTicket();
    expect(await where("POS-1")).toEqual({ project: "POS", pinned: null, choose: false, targets: [{ name: "server", connected: true }], cannotRun: null });

    const { token } = await addMachine(board, "asleep");
    await runnerFetch(board, "/api/runner/repos", { token, method: "PUT", body: { repos: [{ code: "POS", repo: "" }] } });
    await rawMachine("macbook");

    expect(await where("POS-1")).toEqual({
      project: "POS",
      pinned: null,
      choose: true,
      targets: [
        { name: "server", connected: true },
        { name: "asleep", connected: false },
        { name: "macbook", connected: true },
      ],
      cannotRun: null,
    });
    expect((await board.get("/api/tickets/POS-99/run")).status).toBe(404);
  });

  test("work in progress stays on the machine of its last run: nothing to choose", async () => {
    await setup({ server: true });
    const a = await rawMachine("macbook");
    await addTicket();
    const there = run("POS-1", { machine: "macbook" });
    const job = await a.poll();
    await a.report(job.id, "started", started);
    await there;
    await a.report(job.id, "ended", { failed: false, note: "" });

    expect(await where("POS-1")).toMatchObject({ pinned: "macbook", choose: false });
    // What the board says is what it does: no machine named, and it goes there.
    const again = run("POS-1");
    expect((await eventually(a.poll)).ref).toBe("POS-1");
    void again.catch(() => {});
  });

  test("a machine removed and added again under its old name does not hold the Ticket: the owner chooses", async () => {
    await setup({ server: true });
    const a = await rawMachine("macbook");
    await addTicket();
    const there = run("POS-1", { machine: "macbook" });
    const job = await a.poll();
    await a.report(job.id, "started", started);
    await there;
    await board.delete("/api/machines/macbook");
    expect((await ticket("POS-1")).run).toMatchObject({ machine: "macbook", state: "failed" });
    const b = await rawMachine("macbook");

    // The run's machine name matches a machine again, but it is not that machine.
    const next = await where("POS-1");
    expect(next).toMatchObject({ pinned: null, choose: true });
    expect(next.targets.map((t) => t.name)).toEqual(["server", "macbook"]);
    expect((await run("POS-1")).status).toBe(400);

    const chosen = run("POS-1", { machine: "macbook" });
    const fresh = await eventually(b.poll);
    expect(fresh).toMatchObject({ ref: "POS-1", previousSessionId: null });
    expect((await b.report(fresh.id, "started", { ...started, sessionId: "ses_devboardnew" })).status).toBe(200);
    expect((await chosen).status).toBe(200);
  });
});

describe("what a runner may and may not do", () => {
  test("a machine reports only its own runs", async () => {
    await setup();
    const a = await rawMachine("macbook");
    const b = await rawMachine("intruder");
    await addTicket();
    const waiting = run("POS-1", { machine: "macbook" });
    const job = await a.poll();

    expect((await b.report(job.id, "started", started)).status).toBe(403);
    expect((await b.report(job.id, "failed", { reason: "x" })).status).toBe(403);
    expect((await a.report(job.id, "started", { ...started, sessionId: "x; rm -rf ~" })).status).toBe(400);
    expect((await a.report(job.id, "started", started)).status).toBe(200);
    expect((await waiting).status).toBe(200);

    expect((await b.report(job.id, "ended", { failed: true, note: "ไม่ใช่ของฉัน" })).status).toBe(403);
    expect((await ticket("POS-1")).run).toMatchObject({ state: "running", machine: "macbook" });

    // Saying it twice is fine (the first answer may have been lost); the end is kept once, cut at 1000.
    expect((await a.report(job.id, "started", started)).status).toBe(200);
    expect((await a.report(job.id, "ended", { failed: true, note: "x".repeat(3000) })).status).toBe(200);
    expect((await a.report(job.id, "ended", { failed: false, note: "อีกรอบ" })).status).toBe(200);
    const t = await ticket("POS-1");
    expect(t.run.state).toBe("failed");
    expect(t.run.note.length).toBeLessThanOrEqual(1000);
    expect((await a.report("no-such-job", "ended", { failed: false, note: "" })).status).toBe(404);
  });

  test("a start naming a branch that is not a plain branch name is refused, and nothing of it is kept", async () => {
    await setup();
    const a = await rawMachine("macbook");
    await addTicket();
    const waiting = run("POS-1");
    const job = await a.poll();

    // The board later hands the Ticket's branch to git and to a prompt, here and on other machines.
    for (const branch of ["-x", "--upload-pack=touch /tmp/x", "task/../../etc", "task/pos 1", "task/pos-1;id", "t".repeat(201)]) {
      const res = await a.report(job.id, "started", { ...started, branch });
      expect([branch, res.status]).toEqual([branch, 400]);
    }
    expect((await ticket("POS-1")).run).toBeNull();

    expect((await a.report(job.id, "started", { ...started, branch: "slice/7-scan.v2" })).status).toBe(200);
    expect((await (await waiting).json()).ticket).toMatchObject({ branch: "slice/7-scan.v2", status: "in-progress" });
  });

  test("a job nobody reported on in time is cancelled: a runner that asks later gets nothing", async () => {
    await setup({ run: { startTimeoutMs: 200 } });
    const a = await rawMachine("macbook");
    await addTicket();

    const res = await run("POS-1");

    expect(res.status).toBe(409);
    expect(await message(res)).toContain("macbook");
    expect((await ticket("POS-1")).status).toBe("queued");
    expect(await a.poll()).toBeNull();
  });

  test("a runner that took the job but answers after the board gave up is told to stop", async () => {
    await setup({ run: { startTimeoutMs: 300 } });
    const a = await rawMachine("macbook");
    await addTicket();
    const waiting = run("POS-1");
    const job = await a.poll();
    expect((await waiting).status).toBe(409);

    expect((await a.report(job.id, "started", started)).status).toBe(404);
    expect(await ticket("POS-1")).toMatchObject({ status: "queued", run: null });
    // The ระบบ is free again.
    const again = run("POS-1");
    expect((await a.poll()).ref).toBe("POS-1");
    await again;
  });

  test("a poll with no job is held, answers null, and keeps the machine connected meanwhile", async () => {
    await setup({ run: { holdMs: 700 }, machines: { offlineAfterMs: 300, sweepMs: 50 } });
    const a = await rawMachine("macbook");
    const t0 = Date.now();
    const polling = a.poll();
    await Bun.sleep(500);
    expect((await listMachines(board))[0]!.connected).toBe(true);
    expect(await polling).toBeNull();
    expect(Date.now() - t0).toBeGreaterThanOrEqual(600);
  });

  test("a job reaches a runner that is already waiting, without delay", async () => {
    await setup({ run: { holdMs: 4000 } });
    const a = await rawMachine("macbook");
    await addTicket();
    const polling = a.poll();
    await Bun.sleep(100);
    const t0 = Date.now();
    const waiting = run("POS-1");
    const job = await polling;
    expect(Date.now() - t0).toBeLessThan(1000);
    await a.report(job.id, "failed", { reason: "ไม่มี repo" });
    const res = await waiting;
    expect(res.status).toBe(409);
    expect(await message(res)).toContain("ไม่มี repo");
  });
});

/** Ticket 20 — each machine removes its own worktree of a merged Ticket; the board sends refs, never paths. */
describe("after the PR is merged", () => {
  /** The Agent opens PR #7 and hands the Ticket over; the owner ticks the review todo (merged). */
  async function merge(ref = "POS-1", status = "done", number = 7) {
    const { token } = await connectAgent(board);
    await callTool(board, token, "set_card_pr", { ref, number, state: "OPEN" });
    await callTool(board, token, "set_card_status", { ref, status: "in-review" });
    const review = (await openTodos()).find((r: any) => r.source === "review-pr");
    expect((await board.post(`/api/requests/${review.id}/resolve`, {})).status).toBe(200);
    expect(await ticket(ref)).toMatchObject({ status, pr: { number, state: "MERGED" } });
  }
  const openTodos = async () => (await (await board.get("/api/requests?status=open")).json()).requests;
  /** The owner tried it on staging and asked for changes: back in progress, the PR still MERGED. */
  async function uatChanges(changes: string) {
    const uat = (await openTodos()).find((r: any) => r.source === "uat");
    expect((await board.post(`/api/requests/${uat.id}/resolve`, { changes })).status).toBe(200);
    expect(await ticket("POS-1")).toMatchObject({ status: "in-progress", pr: { state: "MERGED" } });
  }
  const activity = async (): Promise<string[]> =>
    (await (await board.get("/api/activity?project=POS")).json()).activity.map((a: any) => a.text);
  const said = (part: string) => eventually(async () => (await activity()).find((t) => t.includes(part)));

  /** macbook's repo has an origin; POS-1 ran there and the Agent pushed a commit from its worktree. */
  async function pushedOn(name: string) {
    const m = await machine(name, { cleanupMs: 100 });
    git(dir, "clone", "-q", "--bare", m.repo, join(dir, `${name}-origin.git`));
    git(m.repo, "remote", "add", "origin", join(dir, `${name}-origin.git`));
    git(m.repo, "fetch", "-q", "origin");
    await addTicket();
    expect((await run("POS-1")).status).toBe(200);
    const worktree = join(m.repo, ".claude/worktrees/pos-1");
    writeFileSync(join(worktree, "b.txt"), "b");
    git(worktree, "add", ".");
    git(worktree, "commit", "-qm", "work");
    git(worktree, "push", "-q", "origin", "task/pos-1");
    return { m, worktree };
  }

  test("the machine's runner removes its own worktree and branch, and the board says so", async () => {
    await setup();
    const { m, worktree } = await pushedOn("macbook");
    release();
    await ended("POS-1");

    await merge();

    const text = await said("ลบ worktree ของ POS-1 แล้ว");
    expect(text).toContain("macbook");
    expect(text).toContain("task/pos-1");
    expect(existsSync(worktree)).toBe(false);
    expect(git(m.repo, "branch", "--list", "task/pos-1")).toBe("");
    expect(m.records()["POS-1"]).toBeUndefined();
    expect((await ticket("POS-1")).run).toMatchObject({ machine: "macbook", worktreeRemoved: true, command: "" });
  }, 20_000);

  test("the machine's runner removes it as soon as the PR is merged, while the Ticket waits on staging", async () => {
    await setup();
    await board.patch("/api/projects/POS", { links: { staging: "https://staging.pos.example" } });
    const { m, worktree } = await pushedOn("macbook");
    release();
    await ended("POS-1");

    await merge("POS-1", "on-staging");

    expect(await said("ลบ worktree ของ POS-1 แล้ว")).toContain("macbook");
    expect(existsSync(worktree)).toBe(false);
    expect(git(m.repo, "branch", "--list", "task/pos-1")).toBe("");
    expect(await ticket("POS-1")).toMatchObject({ status: "on-staging", run: { machine: "macbook", worktreeRemoved: true } });
  }, 20_000);

  test("the worktree of a fix after UAT is not the merged PR's: the machine is not told to remove it until the new PR is merged", async () => {
    await setup();
    await board.patch("/api/projects/POS", { links: { staging: "https://staging.pos.example" } });
    const a = await rawMachine("macbook");
    const due = async () => (await (await a.send("/api/runner/cleanup", undefined, "GET")).json()).refs;
    const tell = (body: unknown) => a.send("/api/runner/cleanup/POS-1", body);
    await addTicket();
    const waiting = run("POS-1");
    await a.report((await a.take(started)).id, "ended", { failed: false, note: "" });
    expect((await waiting).status).toBe(200);
    await merge("POS-1", "on-staging");
    await uatChanges("ยังไม่ตัดสต็อก");
    expect(await due()).toEqual(["POS-1"]); // the merged PR's worktree, not told yet

    const fixing = run("POS-1");
    const fix = { ...started, sessionId: "ses_devboardfix", worktree: "/somewhere/else/.claude/worktrees/pos-1-uat1", branch: "task/pos-1-uat1" };
    await a.report((await a.take(fix)).id, "ended", { failed: false, note: "" });
    expect((await fixing).status).toBe(200);

    // Its latest worktree here is the fix round's: removing it would lose the new PR's work.
    expect(await due()).toEqual([]);
    expect((await tell({ outcome: "removed", branch: "task/pos-1-uat1" })).status).toBe(409);
    expect((await ticket("POS-1")).run).toMatchObject({ worktree: fix.worktree, worktreeRemoved: false });

    await merge("POS-1", "on-staging", 8);
    expect(await due()).toEqual(["POS-1"]);
    expect((await tell({ outcome: "removed", branch: "task/pos-1-uat1" })).status).toBe(200);
    expect(await said("ลบ worktree ของ POS-1 แล้ว บนเครื่อง macbook")).toContain(fix.worktree);
  });

  test("a fix round queued again after a question is still the fix round: not due, and its job is the round's", async () => {
    await setup();
    await board.patch("/api/projects/POS", { links: { staging: "https://staging.pos.example" } });
    const a = await rawMachine("macbook");
    const due = async () => (await (await a.send("/api/runner/cleanup", undefined, "GET")).json()).refs;
    await addTicket();
    const waiting = run("POS-1");
    await a.report((await a.take(started)).id, "ended", { failed: false, note: "" });
    expect((await waiting).status).toBe(200);
    await merge("POS-1", "on-staging");
    await uatChanges("ยังไม่ตัดสต็อก");
    const fixing = run("POS-1");
    const fix = { ...started, sessionId: "ses_devboardfix", worktree: "/somewhere/else/.claude/worktrees/pos-1-uat1", branch: "task/pos-1-uat1" };
    await a.report((await a.take(fix)).id, "ended", { failed: false, note: "" });
    expect((await fixing).status).toBe(200);

    const { token } = await connectAgent(board);
    await callTool(board, token, "append_card_section", { ref: "POS-1", heading: "## คำถาม", body: "ซ่อนหรือปิดปุ่ม?" });
    const question = (await openTodos()).find((r: any) => r.source === "## คำถาม");
    expect((await board.post(`/api/requests/${question.id}/resolve`, { answer: "ปิด" })).status).toBe(200);
    expect((await ticket("POS-1")).status).toBe("queued");
    expect(await due()).toEqual([]);

    const next = run("POS-1");
    const job = await eventually(a.poll);
    expect(job).toMatchObject({ branch: "task/pos-1-uat1", pr: { number: 7, state: "MERGED" }, previousSessionId: "ses_devboardfix" });
    await a.report(job.id, "failed", { reason: "test" });
    expect((await next).status).toBe(409);
  });

  test("work that is not committed stays on the machine, and the board says why", async () => {
    await setup();
    const { m, worktree } = await pushedOn("macbook");
    writeFileSync(join(worktree, "notes.txt"), "ร่าง");
    release();
    await ended("POS-1");

    await merge();

    const text = await said("ไม่ได้ลบ worktree ของ POS-1");
    expect(text).toContain("macbook");
    expect(text).toContain("ยังไม่ได้ commit");
    expect(text).toContain(worktree);
    expect(existsSync(join(worktree, "notes.txt"))).toBe(true);
    expect(m.records()["POS-1"]).toBeDefined();
    await Bun.sleep(300); // later rounds do not try again
    expect((await activity()).filter((t) => t.includes("worktree ของ POS-1"))).toHaveLength(1);
  }, 20_000);

  test("a machine is told only refs of its own merged Tickets, and its word is kept once", async () => {
    await setup();
    const a = await rawMachine("macbook");
    const b = await rawMachine("mini");
    await addTicket();
    const waiting = run("POS-1", { machine: "macbook" });
    const job = await a.take(started);
    expect((await waiting).status).toBe(200);
    const due = async (m: typeof a) => (await (await m.send("/api/runner/cleanup", undefined, "GET")).json()).refs;
    const tell = (m: typeof a, body: unknown) => m.send("/api/runner/cleanup/POS-1", body);

    await merge();
    expect(await due(a)).toEqual([]); // its run is still going
    await a.report(job.id, "ended", { failed: false, note: "" });

    expect(await due(a)).toEqual(["POS-1"]);
    expect(await due(b)).toEqual([]);
    expect((await tell(b, { outcome: "kept", reason: "x" })).status).toBe(404);
    expect((await tell(a, { outcome: "maybe" })).status).toBe(400);
    expect((await tell(a, { outcome: "removed", branch: "--force" })).status).toBe(400);
    expect((await tell(a, { outcome: "kept", reason: "มีไฟล์ที่ยังไม่ได้ commit" })).status).toBe(200);
    expect((await tell(a, { outcome: "removed", branch: "task/pos-1" })).status).toBe(200); // said after: changes nothing

    expect(await due(a)).toEqual([]);
    expect((await activity()).filter((t) => t.includes("worktree ของ POS-1"))).toEqual([
      `ไม่ได้ลบ worktree ของ POS-1 บนเครื่อง macbook: มีไฟล์ที่ยังไม่ได้ commit — ลบเองได้ที่ ${started.worktree}`,
    ]);
    expect((await ticket("POS-1")).run.worktreeRemoved).toBe(false);
  });
});

test("the page bundle lets the owner choose the machine and shows where a Ticket ran", async () => {
  await setup();
  const { bundle } = await pageBundle(board);

  for (const text of ["data-run-machine", "devboard-run-machine:", "รันได้ที่", "session อยู่ที่เครื่องนั้น"]) expect(bundle).toContain(text);
  // Whether to ask is the board's answer (GET /api/tickets/:ref/run), not a rule the page repeats.
  expect(bundle).toMatch(/\.choose\b/);
});
