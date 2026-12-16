import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";

/**
 * Ticket 04 (second brain) — bridges between คลังโน้ต and the rest of the board:
 * lift a decided todo or an owner's timeline line into a note, and turn an idea
 * note into a ระบบ or a planning request for OpenBot.
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function freshBoard() {
  board = await startTestBoard();
  await board.post("/api/projects", { code: "PAY-GW", name: "Payment Gateway" });
  await board.post("/api/projects/PAY-GW/tickets", { title: "webhook ธนาคาร" }); // PAY-GW-1
}

async function json(res: Response | Promise<Response>) {
  return (await res).json() as Promise<any>;
}

/** An Agent asks a decision on PAY-GW-1; returns the request id. */
async function askDecision() {
  const { token } = await connectAgent(board, { name: "Claude", kind: "claude-code" });
  const res = await callTool(board, token, "request_from_me", {
    type: "decision",
    project: "PAY-GW",
    ticket: "PAY-GW-1",
    title: "refund ซ้ำให้ทำอย่างไร?",
    detail: "ธนาคารส่ง webhook ซ้ำได้",
    options: [{ label: "ก) ตอบผลเดิม", recommended: true }, "ข) ตอบ 409"],
  });
  if (res.isError) throw new Error(res.content[0]!.text);
  return res.structuredContent.request.id as number;
}

describe("เก็บ todo ตัดสินใจเป็นโน้ต", () => {
  test("a decided decision becomes a decision note with its options, answer, ระบบ and Ticket", async () => {
    await freshBoard();
    const id = await askDecision();
    await board.post(`/api/requests/${id}/resolve`, { option: 0 });

    const res = await board.post(`/api/notes/from-request/${id}`, {});

    expect(res.status).toBe(201);
    const { note } = await json(res);
    expect(note).toMatchObject({
      kind: "decision",
      title: "refund ซ้ำให้ทำอย่างไร?",
      project: "PAY-GW",
      ticket: "PAY-GW-1",
      author: "owner",
      unreviewed: false,
      source: `request:${id}`,
    });
    expect(note.body).toContain("ธนาคารส่ง webhook ซ้ำได้");
    expect(note.body).toContain("ก) ตอบผลเดิม");
    expect(note.body).toContain("ข) ตอบ 409");
    expect(note.body).toContain("เลือก: ก) ตอบผลเดิม");
  });

  test("lifting the same todo again returns the first note instead of a copy", async () => {
    await freshBoard();
    const id = await askDecision();
    await board.post(`/api/requests/${id}/resolve`, { option: 1 });
    const first = await json(board.post(`/api/notes/from-request/${id}`, {}));

    const again = await board.post(`/api/notes/from-request/${id}`, {});

    expect(again.status).toBe(200);
    expect((await json(again)).note.id).toBe(first.note.id);
    expect((await json(board.get("/api/notes"))).notes).toHaveLength(1);
  });

  test("only a decision that has been answered can be lifted", async () => {
    await freshBoard();
    const open = await askDecision();
    expect((await board.post(`/api/notes/from-request/${open}`, {})).status).toBe(409);

    const todo = await json(board.post("/api/requests", { type: "manual", title: "โทรหาธนาคาร" }));
    await board.post(`/api/requests/${todo.request.id}/resolve`, {});
    expect((await board.post(`/api/notes/from-request/${todo.request.id}`, {})).status).toBe(409);

    expect((await board.post("/api/notes/from-request/999", {})).status).toBe(404);
    expect((await json(board.get("/api/notes"))).notes).toEqual([]);
  });
});

describe("เก็บบันทึกไทม์ไลน์เป็นโน้ต", () => {
  test("an owner's timeline line becomes an owner-only general note", async () => {
    await freshBoard();
    const entry = await json(
      board.post("/api/activity", { project: "PAY-GW", text: "คุยกับธนาคารแล้ว: sandbox จะเปิดวันจันทร์ ต้องใช้ IP คงที่" }),
    );

    const res = await board.post(`/api/notes/from-activity/${entry.activity.id}`, {});

    expect(res.status).toBe(201);
    const { note } = await json(res);
    expect(note).toMatchObject({
      kind: "general",
      project: "PAY-GW",
      author: "owner",
      visibility: "owner-only",
      source: `activity:${entry.activity.id}`,
    });
    expect(note.title).toStartWith("คุยกับธนาคารแล้ว");
    expect(note.body).toContain("ต้องใช้ IP คงที่");
  });

  test("an Agent's line or a git line cannot be lifted", async () => {
    await freshBoard();
    const { token } = await connectAgent(board);
    await callTool(board, token, "log_progress", { project: "PAY-GW", text: "เขียน webhook เสร็จ" });
    const [agentLine] = (await json(board.get("/api/activity?actor=agent"))).activity;

    expect((await board.post(`/api/notes/from-activity/${agentLine.id}`, {})).status).toBe(409);
    const git = await json(board.post("/api/activity", { actor: "git", project: "PAY-GW", text: "merge PAY-GW-1" }));
    expect((await board.post(`/api/notes/from-activity/${git.activity.id}`, {})).status).toBe(409);
    expect((await board.post("/api/notes/from-activity/999", {})).status).toBe(404);
  });
});

async function ideaNote(extra: Record<string, unknown> = {}) {
  const res = await board.post("/api/notes", {
    kind: "idea",
    title: "แอปจองคิวร้านตัดผม",
    body: "ลูกค้าจองผ่าน LINE, ร้านเห็นตารางวันนี้",
    ...extra,
  });
  expect(res.status).toBe(201);
  return (await res.json()).note;
}

describe("แปลงไอเดียเป็นระบบ", () => {
  test("an idea note becomes a new ระบบ in Idea / Scoping and the note links to it", async () => {
    await freshBoard();
    const idea = await ideaNote();

    const res = await board.post(`/api/notes/${idea.id}/to-project`, { code: "barber" });

    expect(res.status).toBe(201);
    const { project, note } = await json(res);
    expect(project).toMatchObject({ code: "BARBER", name: "แอปจองคิวร้านตัดผม", phase: "Idea / Scoping" });
    expect(note).toMatchObject({ id: idea.id, project: "BARBER" });
    expect((await json(board.get(`/api/notes?project=BARBER`))).notes.map((n: any) => n.id)).toEqual([idea.id]);
    const [line] = (await json(board.get("/api/activity?project=BARBER"))).activity;
    expect(line).toMatchObject({ actor: "me" });
    expect(line.text).toContain("แอปจองคิวร้านตัดผม");
  });

  test("the owner can name the ระบบ; a taken code or a non-idea note is refused and nothing changes", async () => {
    await freshBoard();
    const idea = await ideaNote();
    const named = await json(board.post(`/api/notes/${idea.id}/to-project`, { code: "BARBER", name: "จองคิว", category: "ลูกค้า" }));
    expect(named.project).toMatchObject({ name: "จองคิว", category: "ลูกค้า" });

    const other = await ideaNote({ title: "ไอเดียอื่น" });
    expect((await board.post(`/api/notes/${other.id}/to-project`, { code: "PAY-GW" })).status).toBe(409);
    expect((await board.post(`/api/notes/${other.id}/to-project`, {})).status).toBe(400);
    expect((await board.post(`/api/notes/${other.id}/to-project`, { code: "NEW", phase: "Build" })).status).toBe(400);
    expect((await json(board.get(`/api/notes/${other.id}`))).note.project).toBeNull();

    const lesson = await json(board.post("/api/notes", { kind: "lesson", title: "บทเรียน" }));
    expect((await board.post(`/api/notes/${lesson.note.id}/to-project`, { code: "LESSON" })).status).toBe(409);
    expect((await board.get("/api/projects/LESSON")).status).toBe(404);
  });
});
