import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";

let board: TestBoard;

afterEach(async () => {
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
