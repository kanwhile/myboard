import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";
import { openEventStream } from "./sse-helpers.ts";

/**
 * Ticket 04 — the board as the `devboard` tracker of /run-task-queue and /pick-task.
 * Everything goes through MCP (the Agent) and REST (the owner).
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function addProject(code: string, extra: Record<string, unknown> = {}) {
  const res = await board.post("/api/projects", { code, name: `ระบบ ${code}`, ...extra });
  expect(res.status).toBe(201);
}

async function addTicket(code: string, body: Record<string, unknown>) {
  const res = await board.post(`/api/projects/${code}/tickets`, body);
  expect(res.status).toBe(201);
  return (await res.json()).ticket;
}

async function ownerSetStatus(ref: string, status: string) {
  const res = await board.patch(`/api/tickets/${ref}`, { status });
  expect(res.status).toBe(200);
}

async function tool(token: string, name: string, args: Record<string, unknown> = {}) {
  const result = await callTool(board, token, name, args);
  if (result.isError) throw new Error(`${name}: ${result.content[0]?.text}`);
  return result.structuredContent;
}

async function toolError(token: string, name: string, args: Record<string, unknown> = {}) {
  const result = await callTool(board, token, name, args);
  expect(result.isError).toBe(true);
  return result.structuredContent.error as { kind: string; message: string };
}

const refs = (cards: { ref: string }[]) => cards.map((c) => c.ref);

describe("get_card", () => {
  test("returns everything pick-task needs to write task.md", async () => {
    board = await startTestBoard();
    await addProject("PAY", { links: { repo: "~/Sites/pay-gw" }, nextFocus: "เชื่อม sandbox ธนาคาร" });
    const { token } = await connectAgent(board);
    await addTicket("PAY", { title: "สร้างตาราง payment" }); // PAY-1
    await addTicket("PAY", {
      title: "webhook ธนาคาร",
      detail: "รับ callback แล้วอัปเดตสถานะ",
      ac: ["ตรวจลายเซ็น", { text: "retry เมื่อ 5xx", done: true }],
      priority: "P1",
      blockedBy: ["PAY-1"],
    }); // PAY-2

    const got = await tool(token, "get_card", { ref: "pay-2" });
    expect(got.card).toMatchObject({
      ref: "PAY-2",
      project: "PAY",
      title: "webhook ธนาคาร",
      detail: "รับ callback แล้วอัปเดตสถานะ",
      ac: [
        { text: "ตรวจลายเซ็น", done: false },
        { text: "retry เมื่อ 5xx", done: true },
      ],
      priority: "P1",
      status: "queued",
      blockedBy: ["PAY-1"],
      blocked: true,
      branch: "",
      pr: null,
    });
    expect(got.blockedBy).toEqual([{ ref: "PAY-1", title: "สร้างตาราง payment", status: "queued" }]);
    expect(got.project).toMatchObject({ code: "PAY", name: "ระบบ PAY", repo: "~/Sites/pay-gw", nextFocus: "เชื่อม sandbox ธนาคาร" });
  });

  test("an unknown ref is not found", async () => {
    board = await startTestBoard();
    const { token } = await connectAgent(board);
    expect((await toolError(token, "get_card", { ref: "NOPE-1" })).kind).toBe("not-found");
  });
});

describe("set_card_status (Agent state machine)", () => {
  test("pick-task walks a Ticket queued → in-progress → in-review; each move is in the history and Activity", async () => {
    board = await startTestBoard();
    await addProject("POS");
    const { token } = await connectAgent(board, { name: "cc-1" });
    await addTicket("POS", { title: "a" });

    for (const status of ["in-progress", "in-review"]) {
      const { card } = await tool(token, "set_card_status", { ref: "POS-1", status });
      expect(card.status).toBe(status);
    }

    const { ticket } = await (await board.get("/api/tickets/POS-1")).json();
    expect(ticket.by).toBe("cc-1");
    expect(ticket.history.map((h: any) => [h.actor, h.from, h.to])).toEqual([
      ["owner", null, "queued"],
      ["cc-1", "queued", "in-progress"],
      ["cc-1", "in-progress", "in-review"],
    ]);
    const { activity } = await (await board.get("/api/activity?project=POS&actor=agent")).json();
    expect(activity.map((a: any) => a.text)).toEqual(["POS-1 in-progress → in-review", "POS-1 queued → in-progress"]);
    // Agent moves are the Agent's, not the owner's.
    const mine = (await (await board.get("/api/activity?project=POS&actor=me")).json()).activity;
    expect(mine.some((a: any) => a.text.includes("→ in-progress"))).toBe(false);
  });

  test("an Agent cannot close a Ticket in review: done comes only from the owner approving the PR review", async () => {
    board = await startTestBoard();
    await addProject("POS");
    const { token } = await connectAgent(board, { name: "cc-1", scope: "read-write" });
    await addTicket("POS", { title: "a" });
    await tool(token, "set_card_status", { ref: "POS-1", status: "in-progress" });
    await tool(token, "set_card_pr", { ref: "POS-1", number: 7, url: "https://github.com/o/r/pull/7", state: "OPEN" });
    await tool(token, "set_card_status", { ref: "POS-1", status: "in-review" });

    const err = await toolError(token, "set_card_status", { ref: "POS-1", status: "done" });
    expect(err.kind).toBe("conflict");
    expect((await (await board.get("/api/tickets/POS-1")).json()).ticket.status).toBe("in-review");

    const { requests } = await (await board.get("/api/requests?status=open")).json();
    const review = requests.find((r: any) => r.ticket === "POS-1" && r.type === "approve");
    expect((await board.post(`/api/requests/${review.id}/resolve`, {})).status).toBe(200);
    const { ticket } = await (await board.get("/api/tickets/POS-1")).json();
    expect(ticket.status).toBe("done");
    expect(ticket.pr.state).toBe("MERGED");
    expect(ticket.history.at(-1)).toMatchObject({ actor: "owner", from: "in-review", to: "done" });
  });

  test("in-progress may also go to unclear; setting the same status again is a no-op", async () => {
    board = await startTestBoard();
    await addProject("POS");
    const { token } = await connectAgent(board);
    await addTicket("POS", { title: "a" });
    await tool(token, "set_card_status", { ref: "POS-1", status: "in-progress" });
    await tool(token, "set_card_status", { ref: "POS-1", status: "in-progress" });
    const { card } = await tool(token, "set_card_status", { ref: "POS-1", status: "unclear" });
    expect(card.status).toBe("unclear");
    expect(card.history).toHaveLength(3);
  });

  test("moves off the state machine are refused and change nothing", async () => {
    board = await startTestBoard();
    await addProject("POS");
    const { token } = await connectAgent(board);
    await addTicket("POS", { title: "queued" }); // POS-1
    await addTicket("POS", { title: "draft", status: "draft" }); // POS-2
    await addTicket("POS", { title: "unclear", status: "unclear" }); // POS-3

    const refused: [string, string][] = [
      ["POS-1", "done"],
      ["POS-1", "in-review"],
      ["POS-1", "draft"],
      ["POS-2", "in-progress"],
      ["POS-2", "queued"],
      ["POS-3", "queued"],
      ["POS-3", "in-progress"],
    ];
    for (const [ref, status] of refused) {
      const err = await toolError(token, "set_card_status", { ref, status });
      expect(err.kind).toBe("conflict");
    }
    const statuses = (await (await board.get("/api/projects/POS/tickets")).json()).tickets.map((t: any) => t.status);
    expect(statuses).toEqual(["queued", "draft", "unclear"]);
  });

  test("a blocked Ticket cannot be picked up", async () => {
    board = await startTestBoard();
    await addProject("POS");
    const { token } = await connectAgent(board);
    await addTicket("POS", { title: "a" });
    await addTicket("POS", { title: "b", blockedBy: ["POS-1"] });

    const err = await toolError(token, "set_card_status", { ref: "POS-2", status: "in-progress" });
    expect(err.kind).toBe("conflict");
    expect(err.message).toContain("POS-1");
    expect((await (await board.get("/api/tickets/POS-2")).json()).ticket.status).toBe("queued");
  });

  test("a read-only token cannot move a Ticket", async () => {
    board = await startTestBoard();
    await addProject("POS");
    const { token } = await connectAgent(board, { scope: "read" });
    await addTicket("POS", { title: "a" });
    expect((await toolError(token, "set_card_status", { ref: "POS-1", status: "in-progress" })).kind).toBe("forbidden");
  });
});

describe("pick-task's report (report_card, set_card_pr, get_card_pr)", () => {
  test("the Agent reports branch, worktree, herdr tab, step and account/model; the step moves are logged", async () => {
    board = await startTestBoard();
    await addProject("BI");
    const { token } = await connectAgent(board, { name: "oc-1" });
    await addTicket("BI", { title: "star schema" });
    await tool(token, "set_card_status", { ref: "BI-1", status: "in-progress" });

    await tool(token, "report_card", {
      ref: "BI-1",
      branch: "feat/bi-1-star-schema",
      worktree: ".claude/worktrees/task-1",
      tab: "herdr w3 · task-1",
      model: "sonnet · gun-work",
      step: "worktree",
    });
    const { card } = await tool(token, "report_card", { ref: "BI-1", step: "tdd" });
    expect(card).toMatchObject({
      branch: "feat/bi-1-star-schema",
      worktree: ".claude/worktrees/task-1",
      tab: "herdr w3 · task-1",
      model: "sonnet · gun-work",
      step: "tdd",
    });

    const { ticket } = await (await board.get("/api/tickets/BI-1")).json();
    expect(ticket.step).toBe("tdd");
    const texts = (await (await board.get("/api/activity?project=BI&actor=agent")).json()).activity.map((a: any) => a.text);
    expect(texts.slice(0, 2)).toEqual(["BI-1: ขั้นตอน 2/7 เขียน test (TDD)", "BI-1: ขั้นตอน 1/7 เข้า worktree"]);
  });

  test("rejects an unknown step and needs a write token", async () => {
    board = await startTestBoard();
    await addProject("BI");
    const { token } = await connectAgent(board);
    const reader = await connectAgent(board, { name: "reader", scope: "read" });
    await addTicket("BI", { title: "a" });
    expect((await toolError(token, "report_card", { ref: "BI-1", step: "deploy" })).kind).toBe("invalid");
    expect((await toolError(reader.token, "report_card", { ref: "BI-1", branch: "x" })).kind).toBe("forbidden");
  });

  test("the Agent links a PR and updates its state; get_card_pr returns it", async () => {
    board = await startTestBoard();
    await addProject("POS");
    const { token } = await connectAgent(board, { name: "cc-1" });
    await addTicket("POS", { title: "stock ws" });
    expect(await tool(token, "get_card_pr", { ref: "POS-1" })).toEqual({ ref: "POS-1", status: "queued", pr: null, ci: null });

    const stream = await openEventStream(board);
    try {
      await tool(token, "set_card_pr", { ref: "POS-1", number: 41, state: "OPEN", url: "https://github.com/me/pos/pull/41" });
      const opened = await stream.next((m) => m.event === "change" && m.data.type === "pr.opened");
      expect(opened.data.toast).toContain("#41");
      expect(opened.data.project).toBe("POS");
    } finally {
      stream.close();
    }

    for (const state of ["DIRTY", "CHANGES_REQUESTED", "MERGED"]) {
      await tool(token, "set_card_pr", { ref: "POS-1", number: 41, state });
      expect((await tool(token, "get_card_pr", { ref: "POS-1" })).pr).toEqual({
        number: 41,
        state,
        url: "https://github.com/me/pos/pull/41",
      });
    }
    expect((await (await board.get("/api/tickets/POS-1")).json()).ticket.pr.state).toBe("MERGED");
  });

  test("rejects a bad PR number or state", async () => {
    board = await startTestBoard();
    await addProject("POS");
    const { token } = await connectAgent(board);
    await addTicket("POS", { title: "a" });
    expect((await toolError(token, "set_card_pr", { ref: "POS-1", number: 0, state: "OPEN" })).kind).toBe("invalid");
    expect((await toolError(token, "set_card_pr", { ref: "POS-1", number: 3, state: "CLOSED" })).kind).toBe("invalid");
    expect((await toolError(token, "set_card_pr", { ref: "POS-1", number: 3, state: "OPEN", url: "javascript:x" })).kind).toBe(
      "invalid",
    );
  });
});

describe("owner: หยิบ Ticket นี้ and the คิว tab", () => {
  test("picking a Ticket moves it to in-progress, records the /pick-task command and returns it to copy", async () => {
    board = await startTestBoard();
    await addProject("POS");
    await addTicket("POS", { title: "a" });

    const res = await board.post("/api/tickets/POS-1/pick", {});
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.command).toBe("/pick-task POS-1");
    expect(body.ticket.status).toBe("in-progress");
    const { activity } = await (await board.get("/api/activity?project=POS&actor=me")).json();
    expect(activity[0].text).toBe("สั่ง /pick-task POS-1");
  });

  test("a blocked Ticket, or one not in the queue, cannot be picked", async () => {
    board = await startTestBoard();
    await addProject("POS");
    await addTicket("POS", { title: "a", status: "draft" });
    await addTicket("POS", { title: "b", blockedBy: ["POS-1"] });

    const blocked = await board.post("/api/tickets/POS-2/pick", {});
    expect(blocked.status).toBe(409);
    expect((await blocked.json()).error.message).toContain("POS-1");
    expect((await board.post("/api/tickets/POS-1/pick", {})).status).toBe(409);
    expect((await board.post("/api/tickets/NOPE-9/pick", {})).status).toBe(404);
  });

  test("GET /api/queue: running sessions, the queue (blocked last, with what they wait on) and PRs with the next round's job", async () => {
    board = await startTestBoard();
    await addProject("POS");
    const { token } = await connectAgent(board, { name: "cc-1" });
    await addTicket("POS", { title: "running", priority: "P1" }); // POS-1
    await addTicket("POS", { title: "blocked", priority: "P1", blockedBy: ["POS-1"] }); // POS-2
    await addTicket("POS", { title: "next", priority: "P3" }); // POS-3
    for (const title of ["dirty", "changes", "waiting owner"]) await addTicket("POS", { title }); // POS-4..6

    await tool(token, "set_card_status", { ref: "POS-1", status: "in-progress" });
    await tool(token, "report_card", { ref: "POS-1", step: "verify", tab: "herdr w1 · task-1" });
    for (const [ref, state] of [["POS-4", "DIRTY"], ["POS-5", "CHANGES_REQUESTED"], ["POS-6", "OPEN"]] as const) {
      await tool(token, "set_card_status", { ref, status: "in-progress" });
      await tool(token, "set_card_pr", { ref, number: Number(ref.slice(4)) + 40, state });
      await tool(token, "set_card_status", { ref, status: "in-review" });
    }

    const queue = await (await board.get("/api/queue")).json();
    expect(queue.running.map((t: any) => [t.ref, t.step, t.tab])).toEqual([["POS-1", "verify", "herdr w1 · task-1"]]);
    expect(queue.queued.map((t: any) => [t.ref, t.blocked, t.waitingOn])).toEqual([
      ["POS-3", false, []],
      ["POS-2", true, ["POS-1"]],
    ]);
    expect(queue.review.map((t: any) => [t.ref, t.pr.state, t.next])).toEqual([
      ["POS-4", "DIRTY", "fix-conflict"],
      ["POS-5", "CHANGES_REQUESTED", "address-review"],
      ["POS-6", "OPEN", "owner-review"],
    ]);
  });
});

describe("list_cards", () => {
  test("queued Tickets come by priority, then by when they were approved, and skip blocked ones", async () => {
    board = await startTestBoard();
    await addProject("POS");
    const { token } = await connectAgent(board);

    await addTicket("POS", { title: "a", priority: "P2" }); // POS-1
    await addTicket("POS", { title: "b", priority: "P1" }); // POS-2
    await addTicket("POS", { title: "c", priority: "P2" }); // POS-3
    await addTicket("POS", { title: "d", priority: "P3", status: "draft" }); // POS-4, not approved
    await addTicket("POS", { title: "e", priority: "P1", blockedBy: ["POS-3"] }); // POS-5, blocked
    // POS-1 leaves the queue and is approved again later, so it goes behind POS-3.
    await ownerSetStatus("POS-1", "in-progress");
    await ownerSetStatus("POS-1", "queued");

    const { cards } = await tool(token, "list_cards", { status: "queued" });
    expect(refs(cards)).toEqual(["POS-2", "POS-3", "POS-1"]);
  });

  test("a blocked Ticket joins the queue by itself once every Ticket it waits on is done", async () => {
    board = await startTestBoard();
    await addProject("POS");
    await addProject("PAY");
    const { token } = await connectAgent(board);
    await addTicket("POS", { title: "schema" }); // POS-1
    await addTicket("PAY", { title: "api" }); // PAY-1
    await addTicket("POS", { title: "ui", priority: "P1", blockedBy: ["POS-1", "PAY-1"] }); // POS-2

    expect((await (await board.get("/api/tickets/POS-2")).json()).ticket.blocked).toBe(true);
    await ownerSetStatus("POS-1", "done");
    expect(refs((await tool(token, "list_cards", { status: "queued", project: "POS" })).cards)).toEqual([]);

    await ownerSetStatus("PAY-1", "done");
    expect(refs((await tool(token, "list_cards", { status: "queued", project: "POS" })).cards)).toEqual(["POS-2"]);
    expect(refs((await tool(token, "list_cards", { status: "done" })).cards)).toEqual(["POS-1", "PAY-1"]);
  });

  test("rejects an unknown status or ระบบ", async () => {
    board = await startTestBoard();
    const { token } = await connectAgent(board);
    expect((await toolError(token, "list_cards", { status: "doing" })).kind).toBe("invalid");
    expect((await toolError(token, "list_cards", { status: "queued", project: "NOPE" })).kind).toBe("not-found");
  });
});

/** staging-uat 01 — a merged PR goes to ทดสอบบน staging when the ระบบ has a staging link. */
describe("ทดสอบบน staging (on-staging)", () => {
  const STAGING = "https://staging.pos.example";

  /** POS-1 in review with PR #7 open; `staging` is the ระบบ's staging link ("" = none). */
  async function inReview(staging = STAGING) {
    board = await startTestBoard();
    await addProject("POS", { links: { staging } });
    const agent = await connectAgent(board, { name: "cc-1" });
    await addTicket("POS", { title: "ตัดสต็อก" });
    await tool(agent.token, "set_card_status", { ref: "POS-1", status: "in-progress" });
    await tool(agent.token, "set_card_pr", { ref: "POS-1", number: 7, url: "https://github.com/o/r/pull/7", state: "OPEN" });
    await tool(agent.token, "set_card_status", { ref: "POS-1", status: "in-review" });
    return agent.token;
  }
  const openTodos = async () => (await (await board.get("/api/requests?status=open")).json()).requests;
  const ticket = async () => (await (await board.get("/api/tickets/POS-1")).json()).ticket;
  const tick = (id: number, body = {}) => board.post(`/api/requests/${id}/resolve`, body);
  /** The owner approves the review todo (gh cannot be asked in tests, so the tick counts as merged). */
  async function merge() {
    const review = (await openTodos()).find((r: any) => r.source === "review-pr");
    expect((await tick(review.id)).status).toBe(200);
  }
  const uatTodo = async () => (await openTodos()).find((r: any) => r.source === "uat");

  test("an Agent can neither move a Ticket into on-staging nor out of it", async () => {
    const token = await inReview();
    expect((await toolError(token, "set_card_status", { ref: "POS-1", status: "on-staging" })).kind).toBe("conflict");
    await merge();
    expect((await ticket()).status).toBe("on-staging");
    for (const status of ["done", "in-progress", "in-review"]) {
      const err = await toolError(token, "set_card_status", { ref: "POS-1", status });
      expect(err.kind).toBe("conflict");
      expect(err.message).toContain("รอเจ้าของ");
    }
    expect((await ticket()).status).toBe("on-staging");
  });

  test("a merge files one UAT todo for the owner with the staging link and the Agent's test steps", async () => {
    const token = await inReview();
    await tool(token, "append_card_section", {
      ref: "POS-1",
      heading: "## วิธีทดสอบบน staging",
      body: "1. เปิดหน้าขาย → เห็นปุ่มตัดสต็อก",
    });
    await merge();
    const todos = await openTodos();
    expect(todos).toHaveLength(1);
    expect(todos[0]).toMatchObject({
      type: "approve",
      source: "uat",
      ticket: "POS-1",
      project: "POS",
      title: "ทดสอบบน staging · POS-1 ตัดสต็อก",
      where: { url: STAGING },
      detail: "1. เปิดหน้าขาย → เห็นปุ่มตัดสต็อก",
      agent: null,
      blocking: false,
    });
    const { activity } = await (await board.get("/api/activity?project=POS")).json();
    expect(activity.some((a: any) => a.text === "POS-1 → ทดสอบบน staging")).toBe(true);
  });

  test("without test steps the UAT todo warns the owner to test by the acceptance criteria", async () => {
    await inReview();
    await merge();
    expect((await uatTodo()).detail).toContain("ไม่มีวิธีทดสอบ — ทดสอบตาม acceptance criteria");
  });

  test("a ระบบ without a staging link closes the Ticket as done on merge, with no UAT todo", async () => {
    await inReview("");
    await merge();
    expect((await ticket()).status).toBe("done");
    expect(await openTodos()).toEqual([]);
  });

  test("the staging link counts from the merge on: adding it later sends the next merge to UAT", async () => {
    await inReview("");
    await board.patch("/api/projects/POS", { links: { staging: STAGING } });
    await merge();
    expect((await ticket()).status).toBe("on-staging");
  });

  test("ผ่าน closes the Ticket as done", async () => {
    await inReview();
    await merge();
    expect((await tick((await uatTodo()).id)).status).toBe(200);
    const card = await ticket();
    expect(card.status).toBe("done");
    expect(card.history.at(-1)).toMatchObject({ actor: "owner", from: "on-staging", to: "done" });
    expect(await openTodos()).toEqual([]);
    const { activity } = await (await board.get("/api/activity?project=POS")).json();
    expect(activity.some((a: any) => a.text === "POS-1 UAT ผ่าน")).toBe(true);
  });

  test("ผ่าน with a comment still closes the Ticket as done", async () => {
    await inReview();
    await merge();
    expect((await tick((await uatTodo()).id, { comment: "ใช้ได้ แต่ปุ่มสีจางไปนิด" })).status).toBe(200);
    const card = await ticket();
    expect(card.status).toBe("done");
    expect(card.sections.some((s: any) => s.heading === "ขอแก้จากเจ้าของ")).toBe(false);
  });

  test("ขอแก้ sends the Ticket back to in-progress with the owner's words under ขอแก้จากเจ้าของ", async () => {
    await inReview();
    await merge();
    expect((await tick((await uatTodo()).id, { changes: "ปุ่มตัดสต็อกกดแล้วไม่เกิดอะไร" })).status).toBe(200);
    const card = await ticket();
    expect(card.status).toBe("in-progress");
    expect(card.pr).toMatchObject({ number: 7, state: "MERGED" });
    expect(card.sections.at(-1)).toMatchObject({
      heading: "ขอแก้จากเจ้าของ",
      by: "owner",
      body: "UAT บน staging (PR #7): ปุ่มตัดสต็อกกดแล้วไม่เกิดอะไร",
    });
    const { activity } = await (await board.get("/api/activity?project=POS")).json();
    expect(activity.some((a: any) => a.text === "POS-1 UAT ขอแก้")).toBe(true);
  });

  test("a fixed PR merged again comes back to ทดสอบบน staging with a new UAT todo", async () => {
    const token = await inReview();
    await merge();
    await tick((await uatTodo()).id, { changes: "ยังไม่ตัดสต็อก" });
    await tool(token, "set_card_pr", { ref: "POS-1", number: 8, url: "https://github.com/o/r/pull/8", state: "OPEN" });
    await tool(token, "set_card_status", { ref: "POS-1", status: "in-review" });
    await merge();
    expect(await ticket()).toMatchObject({ status: "on-staging", pr: { number: 8, state: "MERGED" } });
    const uat = (await openTodos()).filter((r: any) => r.source === "uat");
    expect(uat).toHaveLength(1);
  });

  test("the owner moving the Ticket out of on-staging by hand closes its UAT todo and nothing else", async () => {
    await inReview();
    await merge();
    const todo = await uatTodo();
    await ownerSetStatus("POS-1", "done");
    expect(await openTodos()).toEqual([]);
    const { request } = await (await board.get(`/api/requests/${todo.id}`)).json();
    expect(request.status).toBe("done");
    expect(request.answer).toContain("ย้ายออกจากทดสอบบน staging");
    const card = await ticket();
    expect(card.status).toBe("done");
    expect(card.sections.some((s: any) => s.heading === "ขอแก้จากเจ้าของ")).toBe(false);
  });

  test("a UAT todo ticked after the Ticket moved on changes nothing", async () => {
    await inReview();
    await merge();
    const todo = await uatTodo();
    // the owner moves it while staying on another status that is not on-staging; the todo is closed with it
    await ownerSetStatus("POS-1", "in-progress");
    expect((await tick(todo.id, { changes: "x" })).status).toBe(409);
    expect((await ticket()).status).toBe("in-progress");
  });

  test("GET /api/queue lists Tickets on staging with the ระบบ's staging link and their PR", async () => {
    await inReview();
    await merge();
    const queue = await (await board.get("/api/queue")).json();
    expect(queue.review).toEqual([]);
    expect(queue.staging.map((t: any) => [t.ref, t.staging, t.pr.number, t.pr.state])).toEqual([
      ["POS-1", STAGING, 7, "MERGED"],
    ]);
    await tick((await uatTodo()).id);
    expect((await (await board.get("/api/queue")).json()).staging).toEqual([]);
  });
});
