import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent, mcpRequest } from "./agent-helpers.ts";
import { openEventStream, type EventStream } from "./sse-helpers.ts";

let board: TestBoard;
let stream: EventStream | undefined;

afterEach(async () => {
  stream?.close();
  stream = undefined;
  await board?.stop();
});

async function freshBoard() {
  board = await startTestBoard();
  await board.post("/api/projects", { code: "PAY-GW", name: "Payment Gateway" });
  await board.post("/api/projects/PAY-GW/tickets", { title: "webhook ธนาคาร" }); // PAY-GW-1
  await board.post("/api/projects", { code: "SHOP", name: "หน้าร้าน" });
}

async function ownerNote(body: Record<string, unknown>) {
  const res = await board.post("/api/notes", body);
  expect(res.status).toBe(201);
  return (await res.json()).note;
}

describe("remember", () => {
  test("an Agent's note is stored unreviewed, logged to Activity and announced with a toast", async () => {
    await freshBoard();
    const { id: agentId, token } = await connectAgent(board, { name: "OpenBot" });
    stream = await openEventStream(board);

    const result = await callTool(board, token, "remember", {
      kind: "lesson",
      title: "webhook ธนาคารยิงซ้ำได้",
      body: "ต้องเช็ก idempotency key ก่อนบันทึก",
      ticket: "pay-gw-1",
      tags: ["Webhook"],
    });

    expect(result.isError).toBeUndefined();
    const { id, warnings } = result.structuredContent;
    expect(id).toBeNumber();
    expect(warnings).toEqual([]);

    const note = (await (await board.get(`/api/notes/${id}`)).json()).note;
    expect(note).toMatchObject({
      kind: "lesson",
      title: "webhook ธนาคารยิงซ้ำได้",
      project: "PAY-GW",
      ticket: "PAY-GW-1",
      tags: ["webhook"],
      author: agentId,
      agent: { id: agentId, name: "OpenBot" },
      visibility: "agents",
      reviewedAt: null,
      unreviewed: true,
    });

    const activity = (await (await board.get("/api/activity?project=PAY-GW")).json()).activity;
    expect(activity[0]).toMatchObject({ actor: "agent", text: "📝 จดโน้ต: webhook ธนาคารยิงซ้ำได้" });

    const event = await stream.next((m) => m.data?.type === "note.created");
    expect(event.data).toMatchObject({ project: "PAY-GW", toast: "📝 OpenBot จดโน้ต: webhook ธนาคารยิงซ้ำได้", data: { id } });
  });

  test("a note with no ระบบ still lands in Activity, and a secret-looking body is warned about", async () => {
    await freshBoard();
    const { token } = await connectAgent(board);

    const result = await callTool(board, token, "remember", {
      kind: "reference",
      title: "วิธีต่อ sandbox",
      body: "api_key=abcdef123456",
    });

    expect(result.structuredContent.warnings).toHaveLength(1);
    const activity = (await (await board.get("/api/activity")).json()).activity;
    expect(activity[0]).toMatchObject({ actor: "agent", project: null, text: "📝 จดโน้ต: วิธีต่อ sandbox" });
  });

  test("an Agent cannot choose visibility or pin, and the schema refuses extra fields", async () => {
    await freshBoard();
    const { token } = await connectAgent(board);

    const list = await (await mcpRequest(board, token, "tools/list")).json();
    const tool = list.result.tools.find((t: any) => t.name === "remember");
    expect(tool.inputSchema.additionalProperties).toBe(false);
    expect(tool.annotations.readOnlyHint).toBe(false);

    const result = await callTool(board, token, "remember", { kind: "idea", title: "x", visibility: "owner-only" });
    expect(result.isError).toBe(true);
    const pinned = await callTool(board, token, "remember", { kind: "idea", title: "x", pinned: true });
    expect(pinned.isError).toBe(true);
  });
});
