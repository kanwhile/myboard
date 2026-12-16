import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";

/**
 * Ticket 07 — pick-task writes back under its headings and the board turns
 * them into the owner's work: decision todos, quota stops in Attention, and
 * a review todo for every PR in review. Everything over MCP (the Agent) and
 * REST (the owner).
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function setup(scope?: string) {
  board = await startTestBoard();
  const res = await board.post("/api/projects", { code: "PAY", name: "Payment" });
  expect(res.status).toBe(201);
  return connectAgent(board, { name: "pick-task", scope });
}

async function addTicket(body: Record<string, unknown> = {}) {
  const res = await board.post(`/api/projects/PAY/tickets`, { title: "webhook ธนาคาร", ...body });
  expect(res.status).toBe(201);
  return (await res.json()).ticket;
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

async function ticket(ref: string) {
  const res = await board.get(`/api/tickets/${ref}`);
  expect(res.status).toBe(200);
  return (await res.json()).ticket;
}

/** A Ticket that pick-task has picked up. */
async function picked(token: string, body: Record<string, unknown> = {}) {
  const t = await addTicket(body);
  await tool(token, "set_card_status", { ref: t.ref, status: "in-progress" });
  return t.ref as string;
}

describe("append_card_section", () => {
  test("keeps the heading and body on the Ticket, in order, for get_card and the owner", async () => {
    const { token } = await setup();
    const ref = await picked(token);

    const first = await tool(token, "append_card_section", { ref, heading: "## บันทึก", body: "เริ่มจาก migration" });
    await tool(token, "append_card_section", { ref, heading: "PR", body: "https://github.com/x/y/pull/3" });

    expect(first.card.sections).toEqual([
      { heading: "บันทึก", body: "เริ่มจาก migration", by: "pick-task", at: expect.any(String) },
    ]);
    const { card } = await tool(token, "get_card", { ref });
    expect(card.sections.map((s: any) => [s.heading, s.body])).toEqual([
      ["บันทึก", "เริ่มจาก migration"],
      ["PR", "https://github.com/x/y/pull/3"],
    ]);
    expect((await ticket(ref)).sections).toHaveLength(2);
    expect(card.status).toBe("in-progress"); // a plain heading moves nothing
  });

  test("keeps the heading and body as sent (the heading without its `## `)", async () => {
    const { token } = await setup();
    const ref = await picked(token);
    const { card } = await tool(token, "append_card_section", { ref, heading: "###  ลิงก์ PR ", body: "  #3  " });
    expect(card.sections.at(-1)).toMatchObject({ heading: "ลิงก์ PR", body: "#3" });
  });

  test("refuses an empty heading or body, an unknown Ticket and a read-only token", async () => {
    const { token } = await setup();
    const ref = await picked(token);
    expect((await toolError(token, "append_card_section", { ref, heading: "##", body: "x" })).kind).toBe("invalid");
    expect((await toolError(token, "append_card_section", { ref, heading: "คำถาม", body: "  " })).kind).toBe("invalid");
    expect((await toolError(token, "append_card_section", { ref: "PAY-99", heading: "คำถาม", body: "x" })).kind).toBe("not-found");

    const reader = await connectAgent(board, { name: "reader", scope: "read" });
    expect((await toolError(reader.token, "append_card_section", { ref, heading: "คำถาม", body: "x" })).kind).toBe("forbidden");
  });
});

async function inbox(query = "?status=open") {
  const res = await board.get(`/api/requests${query}`);
  expect(res.status).toBe(200);
  return (await res.json()).requests as any[];
}

const OWNER_DECISION = [
  "retry ของ webhook ซ้ำให้ทำอย่างไร",
  "ก. ตอบผลเดิม — ปลอดภัย แต่ต้องเก็บผลไว้",
  "ข. ตอบ 409 — ง่าย แต่ธนาคารอาจ retry ไม่หยุด (แนะนำ)",
  "- ค) ไม่ตอบ — ไม่ควรทำ",
].join("\n");

describe("## รอเจ้าของตัดสิน and ## คำถาม", () => {
  test("## รอเจ้าของตัดสิน makes the Ticket unclear and files a decision todo with the options and its source", async () => {
    const { id: agentId, token } = await setup();
    const ref = await picked(token);

    const result = await tool(token, "append_card_section", { ref, heading: "## รอเจ้าของตัดสิน", body: OWNER_DECISION });

    expect(result.card.status).toBe("unclear");
    expect(result.request).toMatchObject({ type: "decision", ticket: ref });
    const [todo] = await inbox();
    expect(todo).toMatchObject({
      id: result.request.id,
      type: "decision",
      project: "PAY",
      ticket: ref,
      source: "## รอเจ้าของตัดสิน",
      blocking: true,
      agent: { id: agentId, name: "pick-task" },
      options: [
        { label: "ก. ตอบผลเดิม — ปลอดภัย แต่ต้องเก็บผลไว้", recommended: false },
        { label: "ข. ตอบ 409 — ง่าย แต่ธนาคารอาจ retry ไม่หยุด", recommended: true },
        { label: "ค) ไม่ตอบ — ไม่ควรทำ", recommended: false },
      ],
    });
    expect(todo.title).toContain(ref);
    expect(todo.detail).toContain("retry ของ webhook ซ้ำให้ทำอย่างไร");
    expect((await ticket(ref)).history.at(-1)).toMatchObject({ actor: "pick-task", from: "in-progress", to: "unclear" });
  });

  test("a separate แนะนำ line picks the recommended option", async () => {
    const { token } = await setup();
    const ref = await picked(token);
    const body = "ก. ใช้ cron\nข. ใช้ queue\nแนะนำ: ข เพราะ retry ได้";
    const { request } = await tool(token, "append_card_section", { ref, heading: "รอเจ้าของตัดสิน", body });
    expect(request.options.map((o: any) => o.recommended)).toEqual([false, true]);
  });

  test("## คำถาม without options files a decision todo answered in the owner's words", async () => {
    const { token } = await setup();
    const ref = await picked(token);

    const { card, request } = await tool(token, "append_card_section", {
      ref,
      heading: "## คำถาม",
      body: "AC ข้อ 2 หมายถึงยอดรวมก่อนหรือหลัง VAT?",
    });

    expect(card.status).toBe("unclear");
    expect(request).toMatchObject({ type: "decision", options: [], source: "## คำถาม" });
  });

  test("on a Ticket in review the todo is filed but the Ticket stays in review", async () => {
    const { token } = await setup();
    const ref = await picked(token);
    await tool(token, "set_card_status", { ref, status: "in-review" });

    const { card, request } = await tool(token, "append_card_section", { ref, heading: "## รอเจ้าของตัดสิน", body: OWNER_DECISION });

    expect(card.status).toBe("in-review");
    expect(request).toMatchObject({ type: "decision", blocking: false });
  });

  test("answering the todo puts the Ticket back in the queue with the answer written back", async () => {
    const { token } = await setup();
    const ref = await picked(token);
    const { request } = await tool(token, "append_card_section", { ref, heading: "## รอเจ้าของตัดสิน", body: OWNER_DECISION });

    const res = await board.post(`/api/requests/${request.id}/resolve`, { option: 1 });
    expect(res.status).toBe(200);

    const after = await ticket(ref);
    expect(after.status).toBe("queued");
    expect(after.history.at(-1)).toMatchObject({ actor: "owner", from: "unclear", to: "queued" });
    expect(after.sections.at(-1)).toMatchObject({ heading: "คำตอบเจ้าของ", by: "owner" });
    expect(after.sections.at(-1).body).toContain("ข. ตอบ 409");
    expect(after.sections.at(-1).body).toContain("รอเจ้าของตัดสิน");
    // pick-task reads it back on its next run
    const { card } = await tool(token, "get_card", { ref });
    expect(card.sections.at(-1).heading).toBe("คำตอบเจ้าของ");
    const { cards } = await tool(token, "list_cards", { status: "queued" });
    expect(cards.map((c: any) => c.ref)).toContain(ref);
  });

  test("the Ticket waits in unclear until every question on it is answered", async () => {
    const { token } = await setup();
    const ref = await picked(token);
    const q1 = (await tool(token, "append_card_section", { ref, heading: "## คำถาม", body: "ข้อแรก?" })).request;
    const q2 = (await tool(token, "append_card_section", { ref, heading: "## คำถาม", body: "ข้อสอง?" })).request;

    await board.post(`/api/requests/${q1.id}/resolve`, { answer: "หลัง VAT" });
    expect((await ticket(ref)).status).toBe("unclear");

    await board.post(`/api/requests/${q2.id}/resolve`, { answer: "ใช่" });
    const after = await ticket(ref);
    expect(after.status).toBe("queued");
    expect(after.sections.filter((s: any) => s.heading === "คำตอบเจ้าของ").map((s: any) => s.body)).toEqual([
      expect.stringContaining("หลัง VAT"),
      expect.stringContaining("ใช่"),
    ]);
  });

  test("pick-task may still open its PR after asking (unclear → in-review); the answer then leaves it in review", async () => {
    const { token } = await setup();
    const ref = await picked(token);
    const { request } = await tool(token, "append_card_section", { ref, heading: "## รอเจ้าของตัดสิน", body: OWNER_DECISION });

    const { card } = await tool(token, "set_card_status", { ref, status: "in-review" });
    expect(card.status).toBe("in-review");
    expect((await toolError(token, "set_card_status", { ref, status: "queued" })).kind).toBe("conflict");

    await board.post(`/api/requests/${request.id}/resolve`, { option: 0 });
    const after = await ticket(ref);
    expect(after.status).toBe("in-review");
    expect(after.sections.at(-1).heading).toBe("คำตอบเจ้าของ");
  });

  test("an answer after the owner already moved the Ticket is written back but does not move it", async () => {
    const { token } = await setup();
    const ref = await picked(token);
    const { request } = await tool(token, "append_card_section", { ref, heading: "## คำถาม", body: "ข้อแรก?" });
    await board.patch(`/api/tickets/${ref}`, { status: "draft" });

    await board.post(`/api/requests/${request.id}/resolve`, { answer: "ตัดออก" });

    const after = await ticket(ref);
    expect(after.status).toBe("draft");
    expect(after.sections.at(-1)).toMatchObject({ heading: "คำตอบเจ้าของ" });
  });
});
