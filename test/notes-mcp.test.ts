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

describe("get_note", () => {
  test("an Agent reads a note in full, and an owner-only note answers like a missing one", async () => {
    await freshBoard();
    const { token } = await connectAgent(board);
    const shared = await ownerNote({ kind: "decision", title: "ใช้ SQLite", body: "เพราะรันในเครื่อง", project: "PAY-GW" });
    const secret = await ownerNote({ kind: "general", title: "เบอร์ช่างแอร์", body: "081" });

    const read = await callTool(board, token, "get_note", { id: shared.id });
    expect(read.isError).toBeUndefined();
    expect(read.structuredContent.note).toEqual(shared);

    const hidden = await callTool(board, token, "get_note", { id: secret.id });
    const missing = await callTool(board, token, "get_note", { id: 9999 });
    expect(hidden.isError).toBe(true);
    expect(hidden.structuredContent.error.kind).toBe("not-found");
    expect(hidden.content[0]!.text).toBe(`ไม่พบโน้ต ${secret.id}`);
    expect(missing.content[0]!.text).toBe("ไม่พบโน้ต 9999");
  });

  test("an archived note answers like a missing one, as recall leaves it out", async () => {
    await freshBoard();
    const { token } = await connectAgent(board);
    const old = await ownerNote({ kind: "lesson", title: "บทเรียนเก่า" });
    await board.patch(`/api/notes/${old.id}`, { archived: true });

    const read = await callTool(board, token, "get_note", { id: old.id });

    expect(read.isError).toBe(true);
    expect(read.structuredContent.error.kind).toBe("not-found");
    expect(read.content[0]!.text).toBe(`ไม่พบโน้ต ${old.id}`);
    expect((await (await board.get(`/api/notes/${old.id}`)).json()).note.archivedAt).toBeString();
  });
});

describe("recall", () => {
  test("returns brief results, never owner-only notes, and ranks the given ระบบ first without hiding others", async () => {
    await freshBoard();
    const { token } = await connectAgent(board);
    const shop = await ownerNote({ kind: "lesson", title: "webhook ร้านค้ายิงซ้ำ", body: "ใช้ idempotency key", project: "SHOP" });
    const cross = await ownerNote({ kind: "reference", title: "เอกสาร webhook กลาง", body: "x".repeat(400) });
    const pay = await ownerNote({ kind: "lesson", title: "webhook ธนาคาร", body: "ธนาคารส่ง webhook ซ้ำ", project: "PAY-GW" });
    await ownerNote({ kind: "general", title: "webhook ส่วนตัว", body: "ไม่ให้ Agent เห็น", visibility: "owner-only" });

    const result = await callTool(board, token, "recall", { query: "webhook", project: "PAY-GW" });

    expect(result.isError).toBeUndefined();
    const notes = result.structuredContent.notes;
    expect(notes.map((n: any) => n.id).sort()).toEqual([shop.id, cross.id, pay.id].sort());
    expect(notes[0]).toEqual({
      id: pay.id,
      title: "webhook ธนาคาร",
      kind: "lesson",
      project: "PAY-GW",
      snippet: "ธนาคารส่ง webhook ซ้ำ",
      unreviewed: false,
    });
    const long = notes.find((n: any) => n.id === cross.id);
    expect(long.snippet.length).toBeLessThanOrEqual(200);
    expect(long.snippet.endsWith("…")).toBe(true);
  });

  test("filters by kind and caps the number of results", async () => {
    await freshBoard();
    const { token } = await connectAgent(board);
    for (let i = 1; i <= 3; i++) await ownerNote({ kind: "idea", title: `ไอเดีย cache ${i}` });
    await ownerNote({ kind: "lesson", title: "บทเรียน cache" });

    const ideas = await callTool(board, token, "recall", { query: "cache", kind: "idea", limit: 2 });
    expect(ideas.structuredContent.notes).toHaveLength(2);
    expect(ideas.structuredContent.notes.every((n: any) => n.kind === "idea")).toBe(true);

    const bad = await callTool(board, token, "recall", { query: "cache", limit: 0 });
    expect(bad.isError).toBe(true);
  });
});

describe("get_project", () => {
  test("includes the ระบบ's pinned notes that Agents may see", async () => {
    await freshBoard();
    const { token } = await connectAgent(board);
    const pinned = await ownerNote({ kind: "decision", title: "ห้ามแก้ schema ตรง", project: "PAY-GW", pinned: true });
    await ownerNote({ kind: "general", title: "ส่วนตัวปักหมุด", project: "PAY-GW", pinned: true });
    await ownerNote({ kind: "lesson", title: "ไม่ได้ปักหมุด", project: "PAY-GW" });
    await ownerNote({ kind: "lesson", title: "ปักหมุดระบบอื่น", project: "SHOP", pinned: true });

    const result = await callTool(board, token, "get_project", { code: "PAY-GW" });

    expect(result.structuredContent.project.code).toBe("PAY-GW");
    expect(result.structuredContent.pinnedNotes).toEqual([pinned]);
  });
});

describe("token scope", () => {
  test("a read-only token can recall and get_note but not remember", async () => {
    await freshBoard();
    const { token } = await connectAgent(board, { scope: "read" });
    const note = await ownerNote({ kind: "lesson", title: "บทเรียน retry" });

    expect((await callTool(board, token, "recall", { query: "retry" })).structuredContent.notes).toHaveLength(1);
    expect((await callTool(board, token, "get_note", { id: note.id })).isError).toBeUndefined();

    const refused = await callTool(board, token, "remember", { kind: "idea", title: "ลองจด" });
    expect(refused.isError).toBe(true);
    expect(refused.structuredContent.error.kind).toBe("forbidden");
    expect((await (await board.get("/api/notes")).json()).notes).toHaveLength(1);
  });

  test("an Agent has no way to delete a note", async () => {
    await freshBoard();
    const { token } = await connectAgent(board);
    const note = await ownerNote({ kind: "lesson", title: "บทเรียนสำคัญ" });

    const list = await (await mcpRequest(board, token, "tools/list")).json();
    const names: string[] = list.result.tools.map((t: any) => t.name);
    expect(names.filter((n) => /note|remember|recall/.test(n)).sort()).toEqual(["get_note", "recall", "remember"]);
    const tried = await mcpRequest(board, token, "tools/call", { name: "delete_note", arguments: { id: note.id } });
    const body = await tried.json();
    expect(body.error ?? body.result?.isError).toBeTruthy();
    expect((await board.get(`/api/notes/${note.id}`)).status).toBe(200);
  });

  test("a revoked token is refused", async () => {
    await freshBoard();
    const { id, token } = await connectAgent(board);
    await fetch(`${board.url}/api/agents/${id}`, { method: "DELETE" });

    const res = await mcpRequest(board, token, "tools/call", { name: "recall", arguments: { query: "x" } });
    expect(res.status).toBe(401);
  });
});

describe("review", () => {
  test("an Agent's note shows as ยังไม่ตรวจ until the owner reviews it", async () => {
    await freshBoard();
    const { id: agentId, token } = await connectAgent(board);
    const { id } = (await callTool(board, token, "remember", { kind: "lesson", title: "คิวต้อง ack" })).structuredContent;

    const before = (await (await board.get(`/api/notes?unreviewed=true&author=${agentId}`)).json()).notes;
    expect(before.map((n: any) => n.id)).toEqual([id]);
    expect((await callTool(board, token, "recall", { query: "ack" })).structuredContent.notes[0].unreviewed).toBe(true);

    expect((await board.post(`/api/notes/${id}/review`, {})).status).toBe(200);

    expect((await (await board.get("/api/notes?unreviewed=true")).json()).notes).toEqual([]);
    expect((await callTool(board, token, "recall", { query: "ack" })).structuredContent.notes[0].unreviewed).toBe(false);
  });

  test("an Agent's general note stays visible to Agents", async () => {
    await freshBoard();
    const { token } = await connectAgent(board);
    const { id } = (await callTool(board, token, "remember", { kind: "general", title: "จดทั่วไป" })).structuredContent;

    expect((await callTool(board, token, "get_note", { id })).structuredContent.note.visibility).toBe("agents");
  });
});
