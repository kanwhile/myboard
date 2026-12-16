import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";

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
