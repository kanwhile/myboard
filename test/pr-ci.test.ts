import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pageBundle, startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";

/** Redesign 13 — the CI of a Ticket's PR, read from GitHub. Never the real gh: a fake prints files. */

let board: TestBoard;
let dir = "";
let token = "";

afterEach(async () => {
  await board?.stop();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const URL_12 = "https://github.com/acme/pos/pull/12";
const NEVER = 3_600_000;

/** statusCheckRollup as `gh pr view --json statusCheckRollup` prints it; null makes gh fail. */
const checks = (rollup: unknown[] | null) =>
  writeFileSync(join(dir, "checks"), rollup === null ? "" : JSON.stringify({ statusCheckRollup: rollup }));
const asked = () => (existsSync(join(dir, "asked")) ? readFileSync(join(dir, "asked"), "utf8") : "");

const run = (status: string, conclusion = "") => ({ __typename: "CheckRun", name: "test", status, conclusion });
const context = (state: string) => ({ __typename: "StatusContext", context: "ci/legacy", state });

async function withPr(rollup: unknown[] | null, opts: { pollMs?: number; status?: "in-progress" | "in-review" } = {}) {
  dir = mkdtempSync(join(tmpdir(), "devboard-gh-"));
  writeFileSync(join(dir, "state"), "OPEN");
  checks(rollup);
  const bin = join(dir, "gh");
  writeFileSync(
    bin,
    `#!/bin/sh
echo "$@" >> "${dir}/asked"
case "$*" in
  *statusCheckRollup*) [ -s "${dir}/checks" ] || exit 1; cat "${dir}/checks" ;;
  *) cat "${dir}/state" ;;
esac
`,
  );
  chmodSync(bin, 0o755);
  board = await startTestBoard({ github: { bin, pollMs: opts.pollMs ?? NEVER } });
  await board.post("/api/projects", { code: "POS", name: "POS", links: { repo: "https://github.com/acme/pos" } });
  await board.post("/api/projects/POS/tickets", { title: "งาน" });
  ({ token } = await connectAgent(board));
  await callTool(board, token, "set_card_status", { ref: "POS-1", status: "in-progress" });
  await callTool(board, token, "set_card_pr", { ref: "POS-1", number: 12, state: "OPEN", url: URL_12 });
  if ((opts.status ?? "in-review") === "in-review") await callTool(board, token, "set_card_status", { ref: "POS-1", status: "in-review" });
}

const ticket = async () => (await (await board.get("/api/tickets/POS-1")).json()).ticket;

async function until(probe: () => Promise<boolean> | boolean, what: string) {
  for (let i = 0; i < 100; i++) {
    if (await probe()) return;
    await Bun.sleep(30);
  }
  throw new Error(`timed out waiting for ${what}`);
}

describe("the CI of a Ticket's PR", () => {
  test("is unknown until the board has asked GitHub", async () => {
    await withPr([run("COMPLETED", "SUCCESS")]);
    expect((await ticket()).ci).toBeNull();
  });

  const cases: [string, unknown[], string][] = [
    ["every check passed", [run("COMPLETED", "SUCCESS"), run("COMPLETED", "SKIPPED"), context("SUCCESS")], "pass"],
    ["a check failed", [run("COMPLETED", "SUCCESS"), run("COMPLETED", "FAILURE")], "fail"],
    ["a status context errored", [context("ERROR")], "fail"],
    ["a check is still running", [run("COMPLETED", "SUCCESS"), run("IN_PROGRESS")], "pending"],
    ["a status context is pending", [context("PENDING")], "pending"],
    ["the PR has no checks", [], "none"],
  ];
  for (const [when, rollup, ci] of cases) {
    test(`is ${ci} when ${when}`, async () => {
      await withPr(rollup, { pollMs: 50 });
      await until(async () => (await ticket()).ci === ci, `ci ${ci}`);
    });
  }

  test("a failure wins over a running check", async () => {
    await withPr([run("QUEUED"), run("COMPLETED", "TIMED_OUT")], { pollMs: 50 });
    await until(async () => (await ticket()).ci === "fail", "ci fail");
  });

  test("follows GitHub as the checks finish", async () => {
    await withPr([run("IN_PROGRESS")], { pollMs: 50 });
    await until(async () => (await ticket()).ci === "pending", "ci pending");
    checks([run("COMPLETED", "SUCCESS")]);
    await until(async () => (await ticket()).ci === "pass", "ci pass");
  });

  test("keeps the last answer while GitHub cannot be asked", async () => {
    await withPr([run("COMPLETED", "FAILURE")], { pollMs: 50 });
    await until(async () => (await ticket()).ci === "fail", "ci fail");
    checks(null);
    const before = asked().split("\n").length;
    await until(() => asked().split("\n").length > before + 1, "another look at GitHub");
    expect((await ticket()).ci).toBe("fail");
  });

  test("is asked right away when the Agent reports the ci step", async () => {
    await withPr([run("IN_PROGRESS")], { status: "in-progress" });
    expect((await ticket()).ci).toBeNull();
    await callTool(board, token, "report_card", { ref: "POS-1", step: "ci" });
    await until(async () => (await ticket()).ci === "pending", "ci pending");
  });

  test("is forgotten when the Ticket gets another PR", async () => {
    await withPr([run("COMPLETED", "FAILURE")], { status: "in-progress" });
    await callTool(board, token, "report_card", { ref: "POS-1", step: "ci" });
    await until(async () => (await ticket()).ci === "fail", "ci fail");
    checks(null);
    await callTool(board, token, "set_card_pr", { ref: "POS-1", number: 13, state: "OPEN", url: "https://github.com/acme/pos/pull/13" });
    expect((await ticket()).ci).toBeNull();
  });

  test("goes out through get_card and get_card_pr", async () => {
    await withPr([run("COMPLETED", "SUCCESS")], { pollMs: 50 });
    await until(async () => (await ticket()).ci === "pass", "ci pass");
    expect((await callTool(board, token, "get_card", { ref: "POS-1" })).structuredContent.card.ci).toBe("pass");
    expect((await callTool(board, token, "get_card_pr", { ref: "POS-1" })).structuredContent).toMatchObject({ ci: "pass" });
  });

  test("shows on the คิว view of PRs in review", async () => {
    await withPr([run("COMPLETED", "FAILURE")], { pollMs: 50 });
    await until(async () => (await ticket()).ci === "fail", "ci fail");
    const queue = await (await board.get("/api/queue")).json();
    expect(queue.review[0]).toMatchObject({ ref: "POS-1", ci: "fail" });
  });
});

test("the page carries the CI pill's words", async () => {
  board = await startTestBoard();
  const { bundle: js } = await pageBundle(board);
  const words = ["CI ผ่าน", "CI ไม่ผ่าน", "CI กำลังรัน", "ไม่มี CI"];
  expect(words.filter((w) => !js.includes(w))).toEqual([]);
});
