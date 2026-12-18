import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";

/**
 * Ticket 04 (second brain) — bridges between คลังโน้ต and the rest of the board:
 * lift a decided todo or an owner's timeline line into a note, and turn an idea
 * note into a ระบบ or a planning request for OpenBot.
 */

let board: TestBoard;
let fakeDir: string | undefined;

afterEach(async () => {
  await board?.stop();
  if (fakeDir) rmSync(fakeDir, { recursive: true, force: true });
  fakeDir = undefined;
});

/** A fake `openbot-cli` (never the real one): records its argv, NUL-separated, to call-<pid>. */
function fakeCli(): string {
  fakeDir = mkdtempSync(join(tmpdir(), "devboard-note-plan-"));
  const path = join(fakeDir, "openbot-cli");
  writeFileSync(path, ["#!/bin/sh", `printf '%s\\0' "$@" > "${fakeDir}/call-$$"`, "exit 0"].join("\n"));
  chmodSync(path, 0o755);
  return path;
}

function calls(): string[][] {
  if (!fakeDir || !existsSync(fakeDir)) return [];
  return readdirSync(fakeDir)
    .filter((f) => f.startsWith("call-"))
    .map((f) => readFileSync(join(fakeDir!, f), "utf8").split("\0").slice(0, -1));
}

async function until<T>(probe: () => Promise<T | undefined> | T | undefined, what: string): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const v = await probe();
    if (v !== undefined) return v;
    await Bun.sleep(30);
  }
  throw new Error(`timed out waiting for ${what}`);
}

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

  test("a picked option reaches the Agent as the choice, and its reason stays in the note", async () => {
    await freshBoard();
    const id = await askDecision();

    // What the รอคุณ pile sends (public/decision.ts): `option`, then the reason onto the lifted note.
    const resolved = await json(board.post(`/api/requests/${id}/resolve`, { option: 1 }));
    const { note } = await json(board.post(`/api/notes/from-request/${id}`, {}));
    const patched = await board.patch(`/api/notes/${note.id}`, { body: `${note.body}\n\n**เหตุผล:** ธนาคารไม่ส่งซ้ำบ่อย` });

    expect(resolved.request.answer).toBe("เลือก: ข) ตอบ 409");
    expect(patched.status).toBe(200);
    const saved = (await json(board.get(`/api/notes/${note.id}`))).note;
    expect(saved.body).toContain("เลือก: ข) ตอบ 409");
    expect(saved.body).toContain("**เหตุผล:** ธนาคารไม่ส่งซ้ำบ่อย");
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

describe("สิ่งที่เก็บเป็นโน้ตแล้ว", () => {
  test("the page can tell which todos and timeline lines already have a note, even archived, until it is deleted", async () => {
    await freshBoard();
    expect(await json(board.get("/api/notes/sources"))).toEqual({ sources: {} });
    const id = await askDecision();
    await board.post(`/api/requests/${id}/resolve`, { option: 0 });
    const fromTodo = (await json(board.post(`/api/notes/from-request/${id}`, {}))).note;
    const entry = await json(board.post("/api/activity", { project: "PAY-GW", text: "คุยกับธนาคารแล้ว" }));
    const fromLine = (await json(board.post(`/api/notes/from-activity/${entry.activity.id}`, {}))).note;
    await board.post("/api/notes", { kind: "lesson", title: "จดเอง" });
    await board.patch(`/api/notes/${fromLine.id}`, { archived: true });

    expect(await json(board.get("/api/notes/sources"))).toEqual({
      sources: { [`request:${id}`]: fromTodo.id, [`activity:${entry.activity.id}`]: fromLine.id },
    });

    await board.delete(`/api/notes/${fromTodo.id}`);
    expect((await json(board.get("/api/notes/sources"))).sources).toEqual({ [`activity:${entry.activity.id}`]: fromLine.id });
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

  test("an owner-only idea's title stays out of the Activity an Agent reads", async () => {
    await freshBoard();
    const { token } = await connectAgent(board);
    const idea = await ideaNote({ title: "ไอเดียลับสุดยอด", visibility: "owner-only" });

    const res = await board.post(`/api/notes/${idea.id}/to-project`, { code: "SECRET", name: "ระบบใหม่" });

    expect(res.status).toBe(201);
    const result = await callTool(board, token, "get_project", { code: "SECRET" });
    expect(result.isError).toBeUndefined();
    const [line] = result.structuredContent.activity;
    expect(line.text).toContain(`#${idea.id}`);
    expect(JSON.stringify(result.structuredContent)).not.toContain("ไอเดียลับสุดยอด");
  });

  test("a note already linked to a ระบบ is refused and no ระบบ is made", async () => {
    await freshBoard();
    const idea = await ideaNote({ project: "PAY-GW" });

    const res = await board.post(`/api/notes/${idea.id}/to-project`, { code: "BARBER" });

    expect(res.status).toBe(409);
    expect((await board.get("/api/projects/BARBER")).status).toBe(404);
    expect((await json(board.get(`/api/notes/${idea.id}`))).note.project).toBe("PAY-GW");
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

describe("ส่งไอเดียให้ OpenBot วางแผน", () => {
  test("records the send in Activity and wakes the planner with the note id and a per-send id", async () => {
    await freshBoard();
    const cli = fakeCli();
    const planner = await connectAgent(board, { name: "OpenBot", kind: "openbot" });
    await board.patch(`/api/agents/${planner.id}`, { dispatch: [cli, "run", "planner"] });
    const idea = await ideaNote({ project: "PAY-GW" });

    const res = await board.post(`/api/notes/${idea.id}/to-plan`, {});

    expect(res.status).toBe(200);
    const { note, agent, activity } = await json(res);
    expect(note.id).toBe(idea.id);
    expect(agent).toMatchObject({ id: planner.id, name: "OpenBot" });
    expect(activity).toMatchObject({ actor: "me", project: "PAY-GW", agent: { id: planner.id } });
    expect(activity.text).toContain("แอปจองคิวร้านตัดผม");

    const woke = await until(
      async () => (await json(board.get(`/api/activity?agent=${planner.id}`))).activity.find((e: any) => /^(คำสั่ง)?ปลุก /.test(e.text)),
      "wake activity",
    );
    expect(woke.text).toContain("ปลุก OpenBot แล้ว");
    const [argv] = calls();
    expect(argv!.slice(0, 2)).toEqual(["run", "planner"]);
    expect(argv![2]).toContain("แอปจองคิวร้านตัดผม");
    expect(argv![2]).toContain(`get_note(${idea.id})`);
    expect(argv![2]).toContain("create_plan");
    expect(argv!.slice(3)).toEqual(["--id", `note-${idea.id}-${activity.id}`]);
  });

  test("with several planners that can be woken, the owner picks one", async () => {
    await freshBoard();
    const cli = fakeCli();
    const a = await connectAgent(board, { name: "OpenBot A", kind: "openbot" });
    const b = await connectAgent(board, { name: "OpenBot B", kind: "openbot" });
    await board.patch(`/api/agents/${a.id}`, { dispatch: [cli, "a"] });
    await board.patch(`/api/agents/${b.id}`, { dispatch: [cli, "b"] });
    const idea = await ideaNote();

    expect((await board.post(`/api/notes/${idea.id}/to-plan`, {})).status).toBe(409);
    const res = await board.post(`/api/notes/${idea.id}/to-plan`, { agent: b.id });

    expect(res.status).toBe(200);
    expect((await json(res)).agent.id).toBe(b.id);
    await until(() => (calls().length ? true : undefined), "dispatch");
    expect(calls()[0]![0]).toBe("b");
  });

  test("is refused without a planner that can be woken, for a non-idea, or for an owner-only idea", async () => {
    await freshBoard();
    const idea = await ideaNote();
    expect((await board.post(`/api/notes/${idea.id}/to-plan`, {})).status).toBe(409); // no planner at all

    const planner = await connectAgent(board, { name: "OpenBot", kind: "openbot" });
    expect((await board.post(`/api/notes/${idea.id}/to-plan`, {})).status).toBe(409); // planner has no dispatch

    const cli = fakeCli();
    await board.patch(`/api/agents/${planner.id}`, { dispatch: [cli] });
    const coder = await connectAgent(board, { name: "Claude", kind: "claude-code" });
    await board.patch(`/api/agents/${coder.id}`, { dispatch: [cli] });
    expect((await board.post(`/api/notes/${idea.id}/to-plan`, { agent: coder.id })).status).toBe(409); // not a planner

    const lesson = await json(board.post("/api/notes", { kind: "lesson", title: "บทเรียน" }));
    expect((await board.post(`/api/notes/${lesson.note.id}/to-plan`, {})).status).toBe(409);

    const secret = await ideaNote({ title: "ไอเดียส่วนตัว", visibility: "owner-only" });
    expect((await board.post(`/api/notes/${secret.id}/to-plan`, {})).status).toBe(409);

    const archived = await ideaNote({ title: "ไอเดียที่เก็บถาวร" });
    await board.patch(`/api/notes/${archived.id}`, { archived: true });
    expect((await board.post(`/api/notes/${archived.id}/to-plan`, {})).status).toBe(409);

    await Bun.sleep(100);
    expect(calls()).toEqual([]);
  });
});
