import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";

/**
 * Ticket 18 — "รัน" starts OpenCode on a Ticket.
 * Never the real opencode: each test gets a fake executable that records its
 * argv and cwd, and (with `hold`) runs until the test releases it.
 */

let board: TestBoard;
let dir = "";

afterEach(async () => {
  if (dir) writeFileSync(join(dir, "release"), "");
  await board?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

type Fake = { exit?: number; output?: string; hold?: boolean };

function git(cwd: string, ...args: string[]): string {
  const p = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd });
  if (p.exitCode !== 0) throw new Error(p.stderr.toString());
  return p.stdout.toString().trim();
}

/** A board whose ระบบ POS lives in a fresh git repo, with a fake opencode. */
async function setup(fake: Fake = {}, opts: { repoPath?: boolean; graceMs?: number } = {}) {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "devboard-run-")));
  const repo = join(dir, "repo");
  git(dir, "init", "-q", "-b", "main", repo);
  writeFileSync(join(repo, "a.txt"), "a");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "init");
  const bin = join(dir, "opencode");
  writeFake(fake);
  board = await startTestBoard({ run: { bin, graceMs: opts.graceMs ?? 250, pollMs: 50 } });
  await board.post("/api/projects", { code: "POS", name: "POS", ...(opts.repoPath === false ? {} : { repoPath: repo }) });
  return { repo, bin };
}

function writeFake({ exit = 0, output = "", hold = false }: Fake) {
  const bin = join(dir, "opencode");
  writeFileSync(join(dir, "output"), output);
  writeFileSync(
    bin,
    `#!/bin/sh
printf '%s\\0' "$PWD" "$@" > "${dir}/call-$$.tmp" && mv "${dir}/call-$$.tmp" "${dir}/call-$$"
${hold ? `while [ -d "${dir}" ] && [ ! -e "${dir}/release" ]; do sleep 0.05; done` : ""}
cat "${dir}/output"
exit ${exit}
`,
  );
  chmodSync(bin, 0o755);
}

const release = () => writeFileSync(join(dir, "release"), "");

function calls(): { cwd: string; argv: string[] }[] {
  return readdirSync(dir)
    .filter((f) => /^call-\d+$/.test(f))
    .map((f) => {
      const [cwd, ...argv] = readFileSync(join(dir, f), "utf8").split("\0").slice(0, -1);
      return { cwd: cwd!, argv };
    });
}

const addTicket = (input: Record<string, unknown> = {}, code = "POS") =>
  board.post(`/api/projects/${code}/tickets`, { title: "งาน", ...input });
const run = (ref: string) => board.post(`/api/tickets/${ref}/run`, {});
const ticket = async (ref: string) => (await (await board.get(`/api/tickets/${ref}`)).json()).ticket;
const message = async (res: Response) => (await res.json()).error.message as string;

async function until<T>(probe: () => Promise<T | false | undefined> | T | false | undefined, what: string): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const v = await probe();
    if (v) return v;
    await Bun.sleep(30);
  }
  throw new Error(`timed out waiting for ${what}`);
}
const ended = (ref: string) =>
  until(async () => {
    const t = await ticket(ref);
    return t.run && t.run.state !== "running" && t;
  }, `${ref} run to end`);

const event = (type: string, extra: object) => JSON.stringify({ type, sessionID: "x", ...extra }) + "\n";

describe("starting a run", () => {
  test("opens a worktree on its own branch, starts opencode there and moves the Ticket to in-progress", async () => {
    const { repo } = await setup({ hold: true });
    await addTicket({ title: "--เชื่อมเครื่องสแกน" });
    const res = await run("POS-1");
    expect(res.status).toBe(200);
    const t = (await res.json()).ticket;
    const worktree = join(repo, ".claude/worktrees/pos-1");
    expect(t).toMatchObject({ status: "in-progress", by: "opencode", branch: "task/pos-1", worktree, step: "worktree" });
    expect(t.run).toMatchObject({ state: "running", worktree, endedAt: null });

    const call = await until(() => calls()[0], "opencode to start");
    expect(call!.cwd).toBe(worktree);
    expect(call!.argv.slice(0, 3)).toEqual(["run", "--session", t.run.sessionId]);
    expect(call!.argv).toContain("--auto");
    expect(call!.argv.at(-1)).toContain("POS-1");
    expect(t.run.command).toContain(t.run.sessionId);
    expect(git(worktree, "branch", "--show-current")).toBe("task/pos-1");
    expect(git(repo, "status", "--porcelain")).toBe(""); // the owner's checkout stays clean
    const { activity } = await (await board.get("/api/activity?project=POS")).json();
    expect(activity.some((a: any) => a.text.includes("รัน POS-1"))).toBe(true);
  });

  test("branches from origin's default branch, not from what the owner has checked out", async () => {
    const { repo } = await setup({ hold: true });
    const origin = join(dir, "origin.git");
    git(dir, "clone", "-q", "--bare", repo, origin);
    git(repo, "remote", "add", "origin", origin);
    const main = git(repo, "rev-parse", "HEAD");
    git(repo, "checkout", "-qb", "wip");
    git(repo, "commit", "-q", "--allow-empty", "-m", "wip");
    await addTicket();
    expect((await run("POS-1")).status).toBe(200);
    expect(git(join(repo, ".claude/worktrees/pos-1"), "rev-parse", "HEAD")).toBe(main);
  });

  test("refuses drafts, blocked Tickets and unknown refs", async () => {
    await setup();
    await addTicket({ status: "draft" });
    await addTicket({ blockedBy: ["POS-1"] });
    expect((await run("POS-1")).status).toBe(409);
    const blocked = await run("POS-2");
    expect(blocked.status).toBe(409);
    expect(await message(blocked)).toContain("POS-1");
    expect((await run("POS-9")).status).toBe(404);
    expect(calls()).toEqual([]);
  });

  test("one run per ระบบ at a time, also when two clicks race", async () => {
    await setup({ hold: true });
    await addTicket();
    await addTicket();
    const results = await Promise.all([run("POS-1"), run("POS-1"), run("POS-2")]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect((await run("POS-2")).status).toBe(409);
    release();
    await ended("POS-1");
    expect((await run("POS-2")).status).toBe(200);
  });
});

describe("when it cannot start, the Ticket stays in the queue and the reason is shown", () => {
  test("no repo path set", async () => {
    await setup({}, { repoPath: false });
    await addTicket();
    const res = await run("POS-1");
    expect(res.status).toBe(409);
    expect(await message(res)).toContain("path");
    expect((await ticket("POS-1")).status).toBe("queued");
  });

  test("opencode is missing", async () => {
    const { bin } = await setup();
    rmSync(bin);
    await addTicket();
    const res = await run("POS-1");
    expect(res.status).toBe(409);
    expect(await message(res)).toContain("opencode");
    expect((await ticket("POS-1")).status).toBe("queued");
  });

  test("opencode fails straight away", async () => {
    await setup({ exit: 1, output: event("error", { error: { type: "provider.no-route", message: "Model unavailable" } }) }, { graceMs: 4000 });
    await addTicket();
    const res = await run("POS-1");
    expect(res.status).toBe(409);
    expect(await message(res)).toContain("Model unavailable");
    const t = await ticket("POS-1");
    expect(t.status).toBe("queued");
    expect(t.run).toMatchObject({ state: "failed", note: "Model unavailable" });
  });
});

describe("after it ends", () => {
  test("an unfinished Ticket keeps the Agent's last words and runs again in the same session and worktree", async () => {
    await setup({ hold: true, output: event("text", { part: { type: "text", text: "ติดที่ test" } }) });
    await addTicket();
    const first = (await (await run("POS-1")).json()).ticket.run;
    release();
    const t = await ended("POS-1");
    expect(t).toMatchObject({ status: "in-progress", run: { state: "ended", note: "ติดที่ test" } });

    expect((await run("POS-1")).status).toBe(200);
    const [a, b] = await until(() => calls().length === 2 && calls(), "the second start");
    expect(a!.cwd).toBe(b!.cwd);
    expect((await ticket("POS-1")).run.sessionId).toBe(first.sessionId);
  });

  test("a failure later on is kept with its reason", async () => {
    await setup({ hold: true, exit: 3, output: "boom\n" });
    await addTicket();
    await run("POS-1");
    release();
    expect((await ended("POS-1")).run).toMatchObject({ state: "failed", note: "boom" });
  });

  test("a Ticket the owner picked by hand but nobody started can be run", async () => {
    await setup({ hold: true });
    await addTicket();
    await board.post("/api/tickets/POS-1/pick", {});
    expect((await run("POS-1")).status).toBe(200);
  });

  test("a Ticket stopped for quota goes back to the queue first", async () => {
    await setup();
    const { token } = await connectAgent(board);
    await addTicket();
    await board.post("/api/tickets/POS-1/pick", {});
    await callTool(board, token, "append_card_section", { ref: "POS-1", heading: "หยุดเพราะโควตา", body: "x" });
    expect((await run("POS-1")).status).toBe(409);
  });
});

describe("a PR that needs fixing", () => {
  /** A Ticket in review whose PR the owner sent back, on `branch`. */
  async function sentBack(branch: string) {
    const { token } = await connectAgent(board);
    await addTicket();
    await board.post("/api/tickets/POS-1/pick", {});
    await callTool(board, token, "report_card", { ref: "POS-1", branch, step: "ci" });
    await callTool(board, token, "set_card_pr", { ref: "POS-1", number: 7, state: "OPEN" });
    await callTool(board, token, "set_card_status", { ref: "POS-1", status: "in-review" });
    const { requests } = await (await board.get("/api/requests?status=open")).json();
    expect((await run("POS-1")).status).toBe(409); // waits for the owner, nothing to fix
    expect((await board.post(`/api/requests/${requests[0].id}/resolve`, { changes: "เพิ่ม test" })).status).toBe(200);
    return token;
  }

  test("runs on the PR's own branch, goes back to in-progress, and asks for a new review after", async () => {
    const { repo } = await setup({ hold: true });
    git(repo, "branch", "slice/7-scan");
    const token = await sentBack("slice/7-scan");
    const res = await run("POS-1");
    expect(res.status).toBe(200);
    const worktree = join(repo, ".claude/worktrees/pos-1");
    expect((await res.json()).ticket).toMatchObject({ status: "in-progress", step: "code", branch: "slice/7-scan", worktree });
    expect(git(worktree, "branch", "--show-current")).toBe("slice/7-scan");
    const call = await until(() => calls()[0], "opencode to start");
    expect(call!.argv.at(-1)).toContain("PR #7");

    await callTool(board, token, "set_card_pr", { ref: "POS-1", number: 7, state: "OPEN" });
    await callTool(board, token, "set_card_status", { ref: "POS-1", status: "in-review" });
    const { requests } = await (await board.get("/api/requests?status=open")).json();
    expect(requests).toMatchObject([{ ticket: "POS-1", source: "review-pr" }]);
  });

  test("uses the worktree pick-task left the branch in", async () => {
    const { repo } = await setup({ hold: true });
    const other = join(dir, "elsewhere");
    git(repo, "worktree", "add", "-q", "-b", "slice/7-scan", other);
    await sentBack("slice/7-scan");
    expect((await (await run("POS-1")).json()).ticket).toMatchObject({ status: "in-progress", worktree: other });
  });

  test("fetches a branch that is only on origin", async () => {
    const { repo } = await setup({ hold: true });
    const origin = join(dir, "origin.git");
    git(repo, "branch", "slice/7-scan");
    git(dir, "clone", "-q", "--bare", repo, origin);
    git(repo, "branch", "-D", "slice/7-scan");
    git(repo, "remote", "add", "origin", origin);
    await sentBack("slice/7-scan");
    expect((await run("POS-1")).status).toBe(200);
    expect(git(join(repo, ".claude/worktrees/pos-1"), "branch", "--show-current")).toBe("slice/7-scan");
  });

  test("never starts a fresh branch or takes over the owner's checkout", async () => {
    const { repo } = await setup();
    await sentBack("slice/gone");
    const gone = await run("POS-1");
    expect(gone.status).toBe(409);
    expect(await message(gone)).toContain("slice/gone");
    git(repo, "checkout", "-qb", "slice/gone");
    expect((await run("POS-1")).status).toBe(409);
    expect((await ticket("POS-1")).status).toBe("in-review");
    expect(calls()).toEqual([]);
  });
});

describe("every run", () => {
  test("asks the Agent to write how to test on staging before it opens the PR", async () => {
    await setup({ hold: true });
    await addTicket();
    await run("POS-1");
    const prompt = (await until(() => calls()[0], "opencode to start"))!.argv.at(-1)!;
    expect(prompt).toContain('append_card_section("POS-1", "## วิธีทดสอบบน staging"');
    expect(prompt).toContain("ทำอะไร → ควรเห็นอะไร");
    expect(prompt.indexOf("วิธีทดสอบบน staging")).toBeLessThan(prompt.indexOf("เปิด PR ด้วย gh"));
  });
});

describe("UAT on staging asked for changes", () => {
  /** A repo with an origin whose main moved on after the merge. */
  function withOrigin(repo: string) {
    const origin = join(dir, "origin.git");
    git(dir, "clone", "-q", "--bare", repo, origin);
    git(repo, "remote", "add", "origin", origin);
    const other = join(dir, "other");
    git(dir, "clone", "-q", origin, other);
    return {
      origin,
      /** Someone else's commit lands on origin's main; answers its sha. */
      advance: (what: string) => {
        git(other, "commit", "-q", "--allow-empty", "-m", what);
        git(other, "push", "-q", "origin", "HEAD:main");
        return git(other, "rev-parse", "HEAD");
      },
      /** A branch pushed to origin, as an Agent's PR would be. */
      push: (branch: string) => {
        git(other, "push", "-q", "origin", `HEAD:refs/heads/${branch}`);
      },
    };
  }

  const openTodos = async () => (await (await board.get("/api/requests?status=open")).json()).requests;
  const todo = async (source: string) => (await openTodos()).find((r: any) => r.source === source);

  /** The Agent opens PR `number` and asks for review; the owner merges it, tries it on staging and asks for `changes`. */
  async function mergedThenSentBack(token: string, number: number, changes: string) {
    await callTool(board, token, "set_card_pr", { ref: "POS-1", number, state: "OPEN" });
    await callTool(board, token, "set_card_status", { ref: "POS-1", status: "in-review" });
    expect((await board.post(`/api/requests/${(await todo("review-pr")).id}/resolve`, {})).status).toBe(200);
    expect((await ticket("POS-1")).status).toBe("on-staging");
    expect((await board.post(`/api/requests/${(await todo("uat")).id}/resolve`, { changes })).status).toBe(200);
    expect(await ticket("POS-1")).toMatchObject({ status: "in-progress", pr: { number, state: "MERGED" } });
  }

  /** POS-1 ran once on task/pos-1, its PR #7 was merged, and UAT asked for a change. */
  async function sentBackFromStaging() {
    const { repo } = await setup({ hold: true });
    const remote = withOrigin(repo);
    await board.patch("/api/projects/POS", { links: { staging: "https://staging.pos.example" } });
    const { token } = await connectAgent(board);
    await addTicket();
    const first = (await (await run("POS-1")).json()).ticket.run;
    release();
    await ended("POS-1");
    rmSync(join(dir, "release"));
    await mergedThenSentBack(token, 7, "ปุ่มตัดสต็อกกดแล้วไม่เกิดอะไร");
    return { repo, remote, token, first };
  }

  test("starts a new branch from origin's latest main in a new worktree and session, and asks for a new PR", async () => {
    const { repo, remote, first } = await sentBackFromStaging();
    const main = remote.advance("PR #7 merged");

    const res = await run("POS-1");
    expect(res.status).toBe(200);
    const worktree = join(repo, ".claude/worktrees/pos-1-uat1");
    const t = (await res.json()).ticket;
    expect(t).toMatchObject({ status: "in-progress", branch: "task/pos-1-uat1", worktree, step: "worktree" });
    expect(t.run.sessionId).not.toBe(first.sessionId);
    expect(git(worktree, "branch", "--show-current")).toBe("task/pos-1-uat1");
    expect(git(worktree, "rev-parse", "HEAD")).toBe(main);

    const call = await until(() => calls().find((c) => c.cwd === worktree), "the UAT fix to start");
    expect(call.argv.slice(0, 3)).toEqual(["run", "--session", t.run.sessionId]);
    const prompt = call.argv.at(-1)!;
    expect(prompt).toContain("PR #7");
    expect(prompt).toContain("merge แล้ว");
    expect(prompt).toContain("task/pos-1-uat1");
    expect(prompt).toContain('"ขอแก้จากเจ้าของ" อันล่าสุด');
    expect(prompt).toContain("เปิด PR ใหม่");
    expect(prompt).toContain("set_card_pr");
    expect(prompt).not.toContain("push เข้า PR เดิม");
    expect(prompt).toContain("ห้าม merge PR · ห้าม push ไป branch หลัก · ห้าม force-push · ห้าม deploy");
  });

  test("a run cut short continues the same UAT fix: same branch, worktree and session", async () => {
    await sentBackFromStaging();
    const fix = (await (await run("POS-1")).json()).ticket;
    release();
    await ended("POS-1");

    const again = (await (await run("POS-1")).json()).ticket;
    expect(again).toMatchObject({ branch: "task/pos-1-uat1", worktree: fix.worktree });
    expect(again.run.sessionId).toBe(fix.run.sessionId);
  });

  test("the new round's worktree is not cleaned up for the merged PR; it goes once the new PR is merged", async () => {
    const { remote, token } = await sentBackFromStaging();
    const fix = (await (await run("POS-1")).json()).ticket;
    release();
    await ended("POS-1");
    rmSync(join(dir, "release"));
    await Bun.sleep(300);
    // The board would remove it if it were the merged PR's: clean, its HEAD on origin's main.
    expect(existsSync(fix.worktree)).toBe(true);
    expect((await ticket("POS-1")).run).toMatchObject({ worktree: fix.worktree, worktreeRemoved: false });

    remote.push("task/pos-1-uat1");
    await mergedThenSentBack(token, 8, "ยังไม่ตัดสต็อก");

    await until(() => !existsSync(fix.worktree), "the new round's worktree to go");
  });

  test("the fix round outlives a question: answered and queued again, the next run goes on with it", async () => {
    const { token } = await sentBackFromStaging();
    const fix = (await (await run("POS-1")).json()).ticket;
    await callTool(board, token, "append_card_section", { ref: "POS-1", heading: "## คำถาม", body: "ก) ซ่อนปุ่ม ข) ปิดปุ่ม" });
    release();
    await ended("POS-1");
    rmSync(join(dir, "release"));
    expect((await board.post(`/api/requests/${(await todo("## คำถาม")).id}/resolve`, { answer: "ซ่อนปุ่ม" })).status).toBe(200);
    expect((await ticket("POS-1")).status).toBe("queued");
    await Bun.sleep(300);
    expect(existsSync(fix.worktree)).toBe(true); // not the merged PR's to clean up

    const again = (await (await run("POS-1")).json()).ticket;
    expect(again).toMatchObject({ branch: "task/pos-1-uat1", worktree: fix.worktree });
    expect(again.run.sessionId).toBe(fix.run.sessionId);
    const prompts = calls().filter((c) => c.cwd === fix.worktree).map((c) => c.argv.at(-1)!);
    expect(prompts).toHaveLength(2);
    for (const prompt of prompts) expect(prompt).toContain("PR #7 merge แล้ว");
  });

  test("a fix round that failed to start is tried again on the same branch, not the next one", async () => {
    await sentBackFromStaging();
    writeFake({ exit: 1, output: "boom" });
    expect((await run("POS-1")).status).toBe(409);
    writeFake({ hold: true });

    const t = (await (await run("POS-1")).json()).ticket;
    expect(t).toMatchObject({ branch: "task/pos-1-uat1", worktree: expect.stringContaining("pos-1-uat1"), step: "worktree" });
  });

  test("once the new PR is linked, a run cut short before review goes on on the round's branch", async () => {
    const { token } = await sentBackFromStaging();
    const fix = (await (await run("POS-1")).json()).ticket;
    await callTool(board, token, "set_card_pr", { ref: "POS-1", number: 8, state: "OPEN" });
    release();
    await ended("POS-1");
    rmSync(join(dir, "release"));
    expect(await ticket("POS-1")).toMatchObject({ status: "in-progress", pr: { number: 8, state: "OPEN" } });

    const again = (await (await run("POS-1")).json()).ticket;
    expect(again).toMatchObject({ branch: "task/pos-1-uat1", worktree: fix.worktree });
    expect(again.run.sessionId).toBe(fix.run.sessionId);
    // PR #8 is the round's now: the prompt no longer asks for a new PR after a merged one.
    const prompts = calls().filter((c) => c.cwd === fix.worktree).map((c) => c.argv.at(-1)!);
    expect(prompts).toHaveLength(2);
    expect(prompts.filter((p) => p.includes("merge แล้ว"))).toHaveLength(1);
    expect(prompts.every((p) => p.includes("task/pos-1-uat1"))).toBe(true);
  });

  test("the new PR merged goes to staging again, and a second ขอแก้ takes the next number", async () => {
    const { remote, token } = await sentBackFromStaging();
    await run("POS-1");
    release();
    await ended("POS-1");
    rmSync(join(dir, "release"));
    remote.push("task/pos-1-uat1"); // the Agent pushed its fix and opened PR #8
    await mergedThenSentBack(token, 8, "ยังไม่ตัดสต็อก");

    const t = (await (await run("POS-1")).json()).ticket;
    expect(t.branch).toBe("task/pos-1-uat2");
    const prompt = (await until(() => calls().find((c) => c.cwd === t.worktree), "the second round to start")).argv.at(-1)!;
    expect(prompt).toContain("PR #8");
  });
});

/** Ticket 20 — a merged PR takes its worktree and local branch with it, never work that is not on origin. */
describe("after the PR is merged", () => {
  /** A ระบบ whose repo has an origin; POS-1 runs (held) and the Agent pushed a commit from its worktree. */
  async function pushedWork() {
    const { repo } = await setup({ hold: true });
    git(dir, "clone", "-q", "--bare", repo, join(dir, "origin.git"));
    git(repo, "remote", "add", "origin", join(dir, "origin.git"));
    git(repo, "fetch", "-q", "origin");
    await addTicket();
    expect((await run("POS-1")).status).toBe(200);
    const worktree = join(repo, ".claude/worktrees/pos-1");
    writeFileSync(join(worktree, "b.txt"), "b");
    git(worktree, "add", ".");
    git(worktree, "commit", "-qm", "work");
    git(worktree, "push", "-q", "origin", "task/pos-1");
    return { repo, worktree };
  }

  /** The Agent opens PR #7 and hands the Ticket over; the owner ticks the review todo (merged). */
  async function merge(ref = "POS-1", status = "done") {
    const { token } = await connectAgent(board);
    await callTool(board, token, "set_card_pr", { ref, number: 7, state: "OPEN" });
    await callTool(board, token, "set_card_status", { ref, status: "in-review" });
    const { requests } = await (await board.get("/api/requests?status=open")).json();
    expect((await board.post(`/api/requests/${requests[0].id}/resolve`, {})).status).toBe(200);
    expect(await ticket(ref)).toMatchObject({ status, pr: { state: "MERGED" } });
  }

  const activity = async (): Promise<string[]> =>
    (await (await board.get("/api/activity?project=POS")).json()).activity.map((a: any) => a.text);
  const said = (part: string) => until(async () => (await activity()).find((t) => t.includes(part)), `Activity "${part}"`);

  test("removes the Ticket's worktree and local branch, and says so", async () => {
    const { repo, worktree } = await pushedWork();
    release();
    await ended("POS-1");

    await merge();

    expect(await said("ลบ worktree ของ POS-1 แล้ว")).toContain("task/pos-1");
    expect(existsSync(worktree)).toBe(false);
    expect(git(repo, "branch", "--list", "task/pos-1")).toBe("");
    expect(git(repo, "worktree", "list")).not.toContain("pos-1");
    expect(git(repo, "status", "--porcelain")).toBe("");
    const t = await ticket("POS-1");
    expect(t.run).toMatchObject({ worktreeRemoved: true, command: "" });
  });

  test("removes it as soon as the PR is merged, while the Ticket waits on staging", async () => {
    const { repo, worktree } = await pushedWork();
    await board.patch("/api/projects/POS", { links: { staging: "https://staging.pos.example" } });
    release();
    await ended("POS-1");

    await merge("POS-1", "on-staging");

    expect(await said("ลบ worktree ของ POS-1 แล้ว")).toContain("task/pos-1");
    expect(existsSync(worktree)).toBe(false);
    expect(git(repo, "branch", "--list", "task/pos-1")).toBe("");
    expect(await ticket("POS-1")).toMatchObject({ status: "on-staging", run: { worktreeRemoved: true } });
  });

  for (const [what, leave] of [
    ["a file that is not committed", (wt: string) => writeFileSync(join(wt, "notes.txt"), "ร่าง")],
    ["a change that is not committed", (wt: string) => writeFileSync(join(wt, "b.txt"), "แก้ค้าง")],
    ["a commit that is not pushed", (wt: string) => git(wt, "commit", "-q", "--allow-empty", "-m", "local only")],
  ] as const) {
    test(`keeps it, branch and all, when it has ${what}, and says why`, async () => {
      const { repo, worktree } = await pushedWork();
      leave(worktree);
      release();
      await ended("POS-1");

      await merge();

      expect(await said("ไม่ได้ลบ worktree ของ POS-1")).toContain(worktree);
      expect(existsSync(join(worktree, "b.txt"))).toBe(true);
      expect(git(repo, "branch", "--list", "task/pos-1")).toContain("task/pos-1");
      expect((await ticket("POS-1")).run).toMatchObject({ worktreeRemoved: false, command: expect.stringContaining(worktree) });
    });
  }

  test("waits for a run that is still going, then removes it once it ends", async () => {
    const { worktree } = await pushedWork();
    await merge();
    await Bun.sleep(200);
    expect(existsSync(worktree)).toBe(true);

    release();

    await until(() => !existsSync(worktree), "the worktree to go");
  });

  test("leaves a worktree the board did not make alone", async () => {
    const { repo } = await setup({ hold: true });
    const other = join(dir, "elsewhere");
    git(repo, "worktree", "add", "-q", "-b", "slice/7-scan", other);
    const { token } = await connectAgent(board);
    await addTicket();
    await board.post("/api/tickets/POS-1/pick", {});
    await callTool(board, token, "report_card", { ref: "POS-1", branch: "slice/7-scan" });
    await callTool(board, token, "set_card_pr", { ref: "POS-1", number: 7, state: "OPEN" });
    await callTool(board, token, "set_card_status", { ref: "POS-1", status: "in-review" });
    const todo = (await (await board.get("/api/requests?status=open")).json()).requests[0];
    await board.post(`/api/requests/${todo.id}/resolve`, { changes: "เพิ่ม test" });
    expect((await (await run("POS-1")).json()).ticket.worktree).toBe(other);
    release();
    await ended("POS-1");

    await merge();

    expect(await said("ไม่ได้ลบ worktree ของ POS-1")).toContain(".claude/worktrees");
    expect(existsSync(other)).toBe(true);
  });

  for (const [what, back] of [
    ["reopened after done", async () => {
      await merge();
      expect((await board.patch("/api/tickets/POS-1", { status: "queued" })).status).toBe(200);
    }],
    ["moved by hand from staging back to in progress", async () => {
      await board.patch("/api/projects/POS", { links: { staging: "https://staging.pos.example" } });
      await merge("POS-1", "on-staging");
      expect((await board.patch("/api/tickets/POS-1", { status: "in-progress" })).status).toBe(200);
    }],
  ] as const) {
    test(`a Ticket ${what} with its PR still merged keeps the worktree of its new run`, async () => {
      const { worktree } = await pushedWork();
      release();
      await ended("POS-1");
      await back();
      await until(() => !existsSync(worktree), "the merged PR's worktree to go");
      rmSync(join(dir, "release"));

      const again = (await (await run("POS-1")).json()).ticket;
      expect(again.run.state).toBe("running");
      release();
      await ended("POS-1");
      await Bun.sleep(300);

      // Clean and on origin's main: the board would remove it if it counted as the merged PR's.
      expect(existsSync(again.worktree)).toBe(true);
      expect((await ticket("POS-1")).run).toMatchObject({ worktreeRemoved: false });
    });
  }

  test("a Ticket closed without a merge keeps its worktree", async () => {
    const { worktree } = await pushedWork();
    release();
    await ended("POS-1");

    expect((await board.patch("/api/tickets/POS-1", { status: "done" })).status).toBe(200);

    await Bun.sleep(200);
    expect(existsSync(worktree)).toBe(true);
    expect((await activity()).some((t) => t.includes("worktree"))).toBe(false);
  });

  test("a merged Ticket whose run ended while the board was down is cleaned up after it comes back", async () => {
    const { worktree } = await pushedWork();
    await merge();

    await board.restart({
      down: async () => {
        release();
        await Bun.sleep(150);
      },
    });

    await until(() => !existsSync(worktree), "the worktree to go");
  });
});

describe("board restart", () => {
  test("the run keeps going and the new board sees it end", async () => {
    await setup({ hold: true });
    await addTicket();
    await run("POS-1");
    await board.restart();
    expect((await ticket("POS-1")).run.state).toBe("running");
    expect((await run("POS-1")).status).toBe(409);
    release();
    await ended("POS-1");
  });
});

describe("repoPath of a ระบบ", () => {
  test("must be an absolute path to a git repo; empty clears it", async () => {
    const { repo } = await setup();
    const patch = (repoPath: unknown) => board.patch("/api/projects/POS", { repoPath });
    expect((await patch("relative/path")).status).toBe(400);
    expect((await patch(join(dir, "nope"))).status).toBe(400);
    expect((await patch(dir)).status).toBe(400);
    expect((await patch(5)).status).toBe(400);
    expect((await (await patch(`${repo}/`)).json()).project.repoPath).toBe(repo);
    expect((await (await patch("")).json()).project.repoPath).toBe("");
    expect(existsSync(repo)).toBe(true);
  });
});

describe("deleting a Ticket that runs", () => {
  test("is refused while its run goes on, and works once it is stopped", async () => {
    await setup({ hold: true });
    await addTicket();
    expect((await run("POS-1")).status).toBe(200);

    const refused = await board.delete("/api/tickets/POS-1");
    expect(refused.status).toBe(409);
    expect(await message(refused)).toContain("หยุดการรัน");
    expect((await board.get("/api/tickets/POS-1")).status).toBe(200);

    expect((await board.post("/api/tickets/POS-1/run/stop", {})).status).toBe(200);
    expect((await board.delete("/api/tickets/POS-1")).status).toBe(200);
    expect((await board.get("/api/tickets/POS-1")).status).toBe(404);
  });

  test("is refused while its run is starting", async () => {
    await setup({ hold: true }, { graceMs: 600 });
    await addTicket();
    const starting = run("POS-1");
    await until(() => calls()[0], "opencode to start");

    const refused = await board.delete("/api/tickets/POS-1");
    expect(refused.status).toBe(409);
    expect(await message(refused)).toContain("กำลังเริ่มรัน");
    expect((await starting).status).toBe(200);
  });
});
