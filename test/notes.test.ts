import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";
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

async function addNote(body: Record<string, unknown>) {
  const res = await board.post("/api/notes", body);
  expect(res.status).toBe(201);
  return (await res.json()) as { note: any; warnings: string[] };
}

describe("จดโน้ต", () => {
  test("the owner's note is stored, reviewed and readable by id", async () => {
    await freshBoard();

    const { note, warnings } = await addNote({
      kind: "decision",
      title: "ใช้ SQLite แทน Postgres",
      body: "ตัดสินใจใช้ **SQLite** เพราะบอร์ดรันในเครื่อง",
      tags: ["DB", "#adr"],
      project: "pay-gw",
    });

    expect(warnings).toEqual([]);
    expect(note).toMatchObject({
      kind: "decision",
      title: "ใช้ SQLite แทน Postgres",
      body: "ตัดสินใจใช้ **SQLite** เพราะบอร์ดรันในเครื่อง",
      tags: ["db", "adr"],
      project: "PAY-GW",
      ticket: null,
      author: "owner",
      agent: null,
      visibility: "agents",
      pinned: false,
      unreviewed: false,
      archivedAt: null,
      source: null,
    });
    expect(note.reviewedAt).toBeString();

    const res = await board.get(`/api/notes/${note.id}`);
    expect(res.status).toBe(200);
    expect((await res.json()).note).toEqual(note);
  });

  test("a general note starts owner-only; other kinds start visible to Agents", async () => {
    await freshBoard();

    const general = await addNote({ kind: "general", title: "เบอร์ช่างแอร์", body: "" });
    const lesson = await addNote({ kind: "lesson", title: "webhook ต้อง idempotent" });
    const chosen = await addNote({ kind: "general", title: "ทั่วไปแต่แชร์", visibility: "agents" });

    expect(general.note.visibility).toBe("owner-only");
    expect(lesson.note.visibility).toBe("agents");
    expect(chosen.note.visibility).toBe("agents");
  });

  test("a note tied to a Ticket takes the Ticket's ระบบ", async () => {
    await freshBoard();

    const { note } = await addNote({ kind: "lesson", title: "ธนาคารส่ง webhook ซ้ำ", ticket: "pay-gw-1" });

    expect(note).toMatchObject({ project: "PAY-GW", ticket: "PAY-GW-1" });
  });

  test("bad input is refused", async () => {
    await freshBoard();

    const cases: Record<string, unknown>[] = [
      { kind: "memory", title: "x" },
      { kind: "idea" },
      { kind: "idea", title: "x", project: "NOPE" },
      { kind: "idea", title: "x", ticket: "PAY-GW-99" },
      { kind: "idea", title: "x", ticket: "PAY-GW-1", project: "SHOP" },
      { kind: "idea", title: "x", visibility: "public" },
      { kind: "idea", title: "x", tags: "db" },
      { kind: "idea", title: "x", author: "someone" },
    ];
    for (const body of cases) {
      const res = await board.post("/api/notes", body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    expect((await board.get("/api/notes/999")).status).toBe(404);
  });
});

async function search(query: string) {
  const res = await board.get(`/api/notes?${query}`);
  expect(res.status).toBe(200);
  return ((await res.json()).notes as any[]).map((n) => n.title);
}

describe("ค้นโน้ต", () => {
  async function seedNotes() {
    await freshBoard();
    await addNote({ kind: "decision", title: "ตัดสินใจใช้ SQLite แทน Postgres", body: "บอร์ดรันในเครื่อง" });
    await addNote({ kind: "lesson", title: "Webhook ต้อง idempotent", body: "ธนาคารส่งซ้ำได้", project: "PAY-GW" });
    await addNote({ kind: "reference", title: "เอกสาร API ธนาคาร", body: "https://bank.example/docs", tags: ["ui"] });
  }

  test("a Thai fragment from the middle of a word finds the note", async () => {
    await seedNotes();

    expect(await search(`q=${encodeURIComponent("สินใจ")}`)).toEqual(["ตัดสินใจใช้ SQLite แทน Postgres"]);
    expect(await search(`q=${encodeURIComponent("นาคาร")}`)).toEqual(
      expect.arrayContaining(["Webhook ต้อง idempotent", "เอกสาร API ธนาคาร"]),
    );
  });

  test("English fragments match ignoring case, and every word must match", async () => {
    await seedNotes();

    expect(await search("q=WEBHO")).toEqual(["Webhook ต้อง idempotent"]);
    expect(await search(`q=${encodeURIComponent("sqlite postgres")}`)).toEqual(["ตัดสินใจใช้ SQLite แทน Postgres"]);
    expect(await search(`q=${encodeURIComponent("sqlite webhook")}`)).toEqual([]);
  });

  test("terms shorter than three characters still match", async () => {
    await seedNotes();

    expect(await search("q=ui")).toEqual(["เอกสาร API ธนาคาร"]);
    expect(await search(`q=${encodeURIComponent("ซ้")}`)).toEqual(["Webhook ต้อง idempotent"]);
    expect(await search(`q=${encodeURIComponent("api ธน")}`)).toEqual(["เอกสาร API ธนาคาร"]);
  });

  test("quotes and FTS operators in the query are taken as plain text", async () => {
    await seedNotes();

    expect(await search(`q=${encodeURIComponent('"SQLite" OR NEAR(')}`)).toEqual([]);
    expect(await search(`q=${encodeURIComponent("100%")}`)).toEqual([]);
  });

  test("pinned notes and notes of the ระบบ asked about rank higher", async () => {
    await freshBoard();
    // Same text, so only the boosts (and then recency) decide the order.
    await addNote({ kind: "lesson", title: "ปักหมุด", body: "retry webhook", pinned: true });
    await addNote({ kind: "lesson", title: "ของระบบ", body: "retry webhook", project: "PAY-GW" });
    await addNote({ kind: "lesson", title: "ล่าสุด", body: "retry webhook" });
    await addNote({ kind: "lesson", title: "ไม่เกี่ยว", body: "อย่างอื่น" });

    expect(await search("q=webhook")).toEqual(["ปักหมุด", "ล่าสุด", "ของระบบ"]);
    expect(await search("q=webhook&about=PAY-GW")).toEqual(["ปักหมุด", "ของระบบ", "ล่าสุด"]);
    expect(await search("about=PAY-GW")).toEqual(["ปักหมุด", "ของระบบ", "ไม่เกี่ยว", "ล่าสุด"]);
  });

  test("without a query, pinned notes come first, then the latest", async () => {
    await freshBoard();
    await addNote({ kind: "idea", title: "เก่า" });
    await addNote({ kind: "idea", title: "ปักหมุด", pinned: true });
    await addNote({ kind: "idea", title: "ใหม่" });

    expect(await search("")).toEqual(["ปักหมุด", "ใหม่", "เก่า"]);
  });
});

describe("แก้ / ปักหมุด / เก็บเข้าคลัง", () => {
  test("the owner edits a note and search follows the new text", async () => {
    await freshBoard();
    const { note } = await addNote({ kind: "idea", title: "ระบบจองคิว", body: "ร่างแรก" });

    const res = await board.patch(`/api/notes/${note.id}`, {
      kind: "decision",
      title: "ระบบจองคิวร้านตัดผม",
      body: "ใช้ LINE แจ้งเตือน",
      tags: ["line"],
      ticket: "PAY-GW-1",
      visibility: "owner-only",
      pinned: true,
    });

    expect(res.status).toBe(200);
    const { note: edited, warnings } = await res.json();
    expect(warnings).toEqual([]);
    expect(edited).toMatchObject({
      id: note.id,
      kind: "decision",
      title: "ระบบจองคิวร้านตัดผม",
      body: "ใช้ LINE แจ้งเตือน",
      tags: ["line"],
      project: "PAY-GW",
      ticket: "PAY-GW-1",
      visibility: "owner-only",
      pinned: true,
      createdAt: note.createdAt,
    });
    expect(await search(`q=${encodeURIComponent("แจ้งเตือน")}`)).toEqual(["ระบบจองคิวร้านตัดผม"]);
    expect(await search(`q=${encodeURIComponent("ร่างแรก")}`)).toEqual([]);
  });

  test("unlinking: an empty ระบบ clears the ระบบ and its Ticket", async () => {
    await freshBoard();
    const { note } = await addNote({ kind: "lesson", title: "x", ticket: "PAY-GW-1" });

    const { note: edited } = await (await board.patch(`/api/notes/${note.id}`, { project: null })).json();

    expect(edited).toMatchObject({ project: null, ticket: null });
  });

  test("an archived note leaves search and lists unless archived ones are asked for", async () => {
    await freshBoard();
    const { note } = await addNote({ kind: "reference", title: "ลิงก์เก่า" });
    await addNote({ kind: "reference", title: "ลิงก์ใหม่" });

    const { note: archived } = await (await board.patch(`/api/notes/${note.id}`, { archived: true })).json();

    expect(archived.archivedAt).toBeString();
    expect(await search("")).toEqual(["ลิงก์ใหม่"]);
    expect(await search(`q=${encodeURIComponent("ลิงก์")}`)).toEqual(["ลิงก์ใหม่"]);
    expect((await search(`q=${encodeURIComponent("ลิงก์")}&archived=true`)).sort()).toEqual(["ลิงก์เก่า", "ลิงก์ใหม่"]);

    const { note: restored } = await (await board.patch(`/api/notes/${note.id}`, { archived: false })).json();
    expect(restored.archivedAt).toBeNull();
    expect(await search("")).toHaveLength(2);
  });

  test("bad edits are refused", async () => {
    await freshBoard();
    const { note } = await addNote({ kind: "idea", title: "x" });

    for (const body of [{ title: "" }, { kind: "memo" }, { pinned: "yes" }, { reviewedAt: null }, { author: "x" }]) {
      const res = await board.patch(`/api/notes/${note.id}`, body);
      expect({ body, status: res.status }).toEqual({ body, status: 400 });
    }
    expect((await board.patch("/api/notes/999", { title: "y" })).status).toBe(404);
  });
});

describe("ลบโน้ต", () => {
  test("the owner deletes a note for good: gone from reads and search, logged in Activity", async () => {
    await freshBoard();
    const { note } = await addNote({ kind: "lesson", title: "webhook ยิงซ้ำ", body: "ต้องเช็ก idempotency", project: "PAY-GW" });
    await addNote({ kind: "lesson", title: "webhook หมดเวลา" });

    const res = await board.delete(`/api/notes/${note.id}`);

    expect(res.status).toBe(200);
    expect((await res.json()).note).toMatchObject({ id: note.id, title: "webhook ยิงซ้ำ" });
    expect((await board.get(`/api/notes/${note.id}`)).status).toBe(404);
    expect(await search(`q=${encodeURIComponent("webhook")}&archived=true`)).toEqual(["webhook หมดเวลา"]);
    expect(await search(`q=${encodeURIComponent("idempotency")}&archived=true`)).toEqual([]);
    const [line] = (await (await board.get("/api/activity?project=PAY-GW")).json()).activity;
    expect(line).toMatchObject({ actor: "me", project: "PAY-GW" });
    expect(line.text).toContain(`#${note.id}`);
    expect((await board.delete(`/api/notes/${note.id}`)).status).toBe(404);
  });

  test("deleting an owner-only note keeps its title out of Activity", async () => {
    await freshBoard();
    const { note } = await addNote({ kind: "general", title: "เบอร์ช่างแอร์", project: "PAY-GW" });

    expect((await board.delete(`/api/notes/${note.id}`)).status).toBe(200);

    const [line] = (await (await board.get("/api/activity?project=PAY-GW")).json()).activity;
    expect(line.text).toContain(`#${note.id}`);
    expect(line.text).not.toContain("เบอร์ช่างแอร์");
  });
});

describe("กรองโน้ต", () => {
  async function seedNotes() {
    await freshBoard();
    await addNote({ kind: "decision", title: "ใช้ SQLite", project: "PAY-GW", tags: ["db"] });
    await addNote({ kind: "lesson", title: "webhook ซ้ำ", project: "PAY-GW", tags: ["webhook", "db"] });
    await addNote({ kind: "idea", title: "แอปสะสมแต้ม", tags: ["webhook"] });
    await addNote({ kind: "lesson", title: "รูปสินค้าโหลดช้า", project: "shop" });
  }

  test("by kind, ระบบ and tag, combined with each other and with the query", async () => {
    await seedNotes();

    expect(await search("kind=lesson")).toEqual(["รูปสินค้าโหลดช้า", "webhook ซ้ำ"]);
    expect(await search("project=pay-gw")).toEqual(["webhook ซ้ำ", "ใช้ SQLite"]);
    expect(await search("tag=%23DB")).toEqual(["webhook ซ้ำ", "ใช้ SQLite"]);
    expect(await search("kind=lesson&project=PAY-GW")).toEqual(["webhook ซ้ำ"]);
    expect(await search("tag=webhook&project=PAY-GW")).toEqual(["webhook ซ้ำ"]);
    expect(await search(`q=${encodeURIComponent("แต้ม")}&tag=webhook`)).toEqual(["แอปสะสมแต้ม"]);
  });

  test("by author and ยังไม่ตรวจ: the owner's notes are reviewed when written", async () => {
    await seedNotes();

    expect(await search("author=owner")).toHaveLength(4);
    expect(await search("author=agent-x")).toEqual([]);
    expect(await search("unreviewed=true")).toEqual([]);
  });

  test("an unknown kind is refused", async () => {
    await seedNotes();

    expect((await board.get("/api/notes?kind=memo")).status).toBe(400);
  });
});

describe("ตรวจโน้ต", () => {
  test("reviewing an already reviewed note keeps when it was reviewed", async () => {
    await freshBoard();
    const { note } = await addNote({ kind: "lesson", title: "x" });

    const res = await board.post(`/api/notes/${note.id}/review`, {});

    expect(res.status).toBe(200);
    expect((await res.json()).note).toMatchObject({ id: note.id, unreviewed: false, reviewedAt: note.reviewedAt });
    expect((await board.post("/api/notes/999/review", {})).status).toBe(404);
  });
});

describe("เตือนความลับ", () => {
  const secrets = [
    "token: ghp_0123456789abcdefghijABCDEFGHIJ012345",
    "AWS AKIAIOSFODNN7EXAMPLE",
    "OPENAI sk-proj-abcdefghijklmnopqrstuvwx",
    "password = hunter2hunter2",
    "รหัสผ่าน: s3cretPass!",
    "Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456",
    "-----BEGIN OPENSSH PRIVATE KEY-----",
  ];

  test("content that looks like a key, token or password is saved with a warning", async () => {
    await freshBoard();

    for (const body of secrets) {
      const { note, warnings } = await addNote({ kind: "reference", title: "ตั้งค่า", body });
      expect({ body, warned: warnings.length > 0 }).toEqual({ body, warned: true });
      expect(note.body).toBe(body);
    }
  });

  test("talking about secrets without a value is not warned about", async () => {
    await freshBoard();

    for (const body of ["ใส่ BANK_SANDBOX_API_KEY= ใน .env", "password ต้องยาวอย่างน้อย 12 ตัว", "ใช้ token จาก keychain"]) {
      const { warnings } = await addNote({ kind: "lesson", title: "ความลับ", body });
      expect({ body, warnings }).toEqual({ body, warnings: [] });
    }
  });

  test("an edit that adds a secret is warned about too", async () => {
    await freshBoard();
    const { note } = await addNote({ kind: "reference", title: "ตั้งค่า" });

    const { warnings } = await (await board.patch(`/api/notes/${note.id}`, { body: secrets[0] })).json();

    expect(warnings.length).toBeGreaterThan(0);
  });
});

describe("อัปเดตสด", () => {
  test("adding and editing a note are pushed to open pages", async () => {
    await freshBoard();
    stream = await openEventStream(board);
    await stream.next((m) => m.event === "ready");

    const { note } = await addNote({ kind: "idea", title: "แอปสะสมแต้ม", project: "SHOP" });
    const created = await stream.next((m) => m.data?.type === "note.created");
    expect(created.data).toMatchObject({ project: "SHOP", data: { id: note.id, title: "แอปสะสมแต้ม" } });

    await board.patch(`/api/notes/${note.id}`, { pinned: true });
    const updated = await stream.next((m) => m.data?.type === "note.updated");
    expect(updated.data).toMatchObject({ project: "SHOP", data: { id: note.id, pinned: true } });

    await board.delete(`/api/notes/${note.id}`);
    const deleted = await stream.next((m) => m.data?.type === "note.deleted");
    expect(deleted.data).toMatchObject({ project: "SHOP", data: { id: note.id } });
  });
});
