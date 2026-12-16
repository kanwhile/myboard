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
