import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";
import { addMachine, runnerFetch } from "./machine-helpers.ts";

/** Ticket 19 — a PR in review follows GitHub. Never the real gh: a fake prints the state in a file. */

let board: TestBoard;
let dir = "";

afterEach(async () => {
  await board?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const URL_12 = "https://github.com/acme/pos/pull/12";
const NEVER = 3_600_000;
/** What GitHub says; "" makes gh fail. */
const github = (state: string) => writeFileSync(join(dir, "state"), state);
const asked = () => (existsSync(join(dir, "asked")) ? readFileSync(join(dir, "asked"), "utf8") : "");

async function inReview(state: string, opts: { pollMs?: number; repo?: string | null; url?: string; staging?: string } = {}) {
  dir = mkdtempSync(join(tmpdir(), "devboard-gh-"));
  github(state);
  const bin = join(dir, "gh");
  writeFileSync(bin, `#!/bin/sh\necho "$@" >> "${dir}/asked"\n[ -s "${dir}/state" ] || exit 1\ncat "${dir}/state"\n`);
  chmodSync(bin, 0o755);
  board = await startTestBoard({ github: { bin, pollMs: opts.pollMs ?? NEVER } });
  await board.post("/api/projects", { code: "POS", name: "POS", links: { ...(opts.repo === null ? {} : { repo: opts.repo ?? "https://github.com/acme/pos" }), ...(opts.staging ? { staging: opts.staging } : {}) } });
  await board.post("/api/projects/POS/tickets", { title: "งาน" });
  const { token } = await connectAgent(board);
  await callTool(board, token, "set_card_status", { ref: "POS-1", status: "in-progress" });
  await callTool(board, token, "set_card_pr", { ref: "POS-1", number: 12, state: "OPEN", url: opts.url ?? URL_12 });
  await callTool(board, token, "set_card_status", { ref: "POS-1", status: "in-review" });
  return (await openTodos())[0];
}

const openTodos = async () => (await (await board.get("/api/requests?status=open")).json()).requests;
const ticket = async () => (await (await board.get("/api/tickets/POS-1")).json()).ticket;
const tick = (id: number, body = {}) => board.post(`/api/requests/${id}/resolve`, body);

async function until(probe: () => Promise<boolean> | boolean, what: string) {
  for (let i = 0; i < 100; i++) {
    if (await probe()) return;
    await Bun.sleep(30);
  }
  throw new Error(`timed out waiting for ${what}`);
}

describe("ticking the review todo", () => {
  for (const state of ["OPEN", "CLOSED"]) {
    test(`is refused while the PR is ${state} on GitHub`, async () => {
      const todo = await inReview(state);
      const res = await tick(todo.id);
      expect(res.status).toBe(409);
      expect((await res.json()).error.message).toContain("PR #12");
      expect((await ticket()).status).toBe("in-review");
      expect(await openTodos()).toHaveLength(1);
      expect(asked()).toContain(URL_12);
    });
  }

  test("closes the Ticket once it is merged", async () => {
    const todo = await inReview("MERGED");
    expect((await tick(todo.id)).status).toBe(200);
    expect(await ticket()).toMatchObject({ status: "done", pr: { state: "MERGED" } });
  });

  test("counts as merged when GitHub cannot be asked, and Activity says so", async () => {
    const todo = await inReview("");
    expect((await tick(todo.id)).status).toBe(200);
    expect((await ticket()).status).toBe("done");
    const { activity } = await (await board.get("/api/activity?project=POS")).json();
    expect(activity.some((a: any) => a.text.includes("กับ GitHub ไม่ได้"))).toBe(true);
  });

  test("asking for changes does not need GitHub", async () => {
    const todo = await inReview("OPEN");
    expect((await tick(todo.id, { changes: "แก้ชื่อ" })).status).toBe(200);
    expect((await ticket()).pr.state).toBe("CHANGES_REQUESTED");
    expect(asked()).toBe("");
  });
});

describe("a PR merged on GitHub", () => {
  test("closes the Ticket and its todo without a tick", async () => {
    await inReview("OPEN", { pollMs: 50 });
    await until(() => asked() !== "", "a look at GitHub");
    expect((await ticket()).status).toBe("in-review");
    github("MERGED");
    await until(async () => (await ticket()).status === "done", "the Ticket to close");
    expect((await ticket()).pr.state).toBe("MERGED");
    expect(await openTodos()).toEqual([]);
  });

  test("also after the owner asked for changes", async () => {
    const todo = await inReview("OPEN", { pollMs: 50 });
    await tick(todo.id, { changes: "แก้ชื่อ" });
    github("MERGED");
    await until(async () => (await ticket()).status === "done", "the Ticket to close");
  });

  test("of a repo that is not the ระบบ's never closes a Ticket by itself", async () => {
    await inReview("MERGED", { pollMs: 30, url: "https://github.com/other/repo/pull/12" });
    await Bun.sleep(300);
    expect((await ticket()).status).toBe("in-review");
    await board.patch("/api/projects/POS", { links: { repo: "https://github.com/other/repo.git" } });
    await until(async () => (await ticket()).status === "done", "the Ticket to close");
  });
});

/** multi-machine-runs 06 — the repo is only on another machine: the server has no link and no `repoPath`. */
describe("a PR of a repo that only another machine holds", () => {
  /** A machine says, as its runner does, which repo it holds of a ระบบ. */
  async function declare(name: string, repos: { code: string; repo: string }[]) {
    const { token } = await addMachine(board, name);
    const res = await runnerFetch(board, "/api/runner/repos", { token, method: "PUT", body: { repos } });
    expect(res.status).toBe(200);
  }
  const stays = async () => {
    await Bun.sleep(300);
    expect((await ticket()).status).toBe("in-review");
  };

  test("closes the Ticket once merged, asking the server's own gh", async () => {
    await inReview("MERGED", { pollMs: 30, repo: null, url: "https://github.com/Acme/POS/pull/12" });
    await stays();
    expect(asked()).toBe("");

    await declare("macbook", [{ code: "POS", repo: "Acme/POS" }]);
    await until(async () => (await ticket()).status === "done", "the Ticket to close");
    expect((await ticket()).pr.state).toBe("MERGED");
    expect(await openTodos()).toEqual([]);
    expect(asked()).toContain("pr view https://github.com/Acme/POS/pull/12");
  });

  test("of another repo, or declared for another ระบบ, does not", async () => {
    await inReview("MERGED", { pollMs: 30, repo: null, url: "https://github.com/other/repo/pull/12" });
    await board.post("/api/projects", { code: "INV", name: "INV" });
    await declare("macbook", [
      { code: "POS", repo: "acme/pos" },
      { code: "INV", repo: "other/repo" },
    ]);
    await stays();
    expect(asked()).toBe("");
  });

  test("does not once that machine was removed", async () => {
    await inReview("OPEN", { pollMs: 30, repo: null });
    await declare("macbook", [{ code: "POS", repo: "acme/pos" }]);
    await until(() => asked() !== "", "a look at GitHub");
    expect((await board.delete("/api/machines/macbook")).status).toBe(204);
    await Bun.sleep(100); // a pass that began before the removal
    github("MERGED");
    await stays();
  });

  test("still checks the owner's tick with GitHub, and takes their word when it cannot ask", async () => {
    const todo = await inReview("OPEN", { repo: null });
    await declare("macbook", [{ code: "POS", repo: "acme/pos" }]);
    expect((await tick(todo.id)).status).toBe(409);
    github("");
    expect((await tick(todo.id)).status).toBe(200);
    expect((await ticket()).status).toBe("done");
    const { activity } = await (await board.get("/api/activity?project=POS")).json();
    expect(activity.some((a: any) => a.text.includes("กับ GitHub ไม่ได้"))).toBe(true);
  });
});

/** staging-uat 01 — a ระบบ with a staging link: a merge means "try it on staging", not done. */
describe("a merged PR of a ระบบ with a staging link", () => {
  const STAGING = "https://staging.pos.example";
  const uat = async () => (await openTodos()).filter((r: any) => r.source === "uat");

  test("merged on GitHub: the Ticket goes to on-staging and the owner gets one UAT todo", async () => {
    await inReview("OPEN", { pollMs: 50, staging: STAGING });
    await until(() => asked() !== "", "a look at GitHub");
    github("MERGED");
    await until(async () => (await ticket()).status === "on-staging", "the Ticket to reach staging");
    expect((await ticket()).pr.state).toBe("MERGED");
    await Bun.sleep(200); // more polls: still one todo
    const todos = await openTodos();
    expect(todos).toHaveLength(1);
    expect(todos[0]).toMatchObject({ source: "uat", type: "approve", where: { url: STAGING }, title: "ทดสอบบน staging · POS-1 งาน" });
  });

  test("ticking the review todo after the merge does the same", async () => {
    const todo = await inReview("MERGED", { staging: STAGING });
    expect((await tick(todo.id)).status).toBe(200);
    expect(await ticket()).toMatchObject({ status: "on-staging", pr: { state: "MERGED" } });
    expect(await uat()).toHaveLength(1);
  });

  test("the review todo says a pass goes to ทดสอบบน staging", async () => {
    const todo = await inReview("OPEN", { staging: STAGING });
    expect(todo.detail).toContain("ผ่าน = merge ใน GitHub แล้วบอร์ดย้าย POS-1 ไปทดสอบบน staging (ระบบที่ไม่มี staging ปิดเป็น done)");
  });
});
