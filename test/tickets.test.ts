import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function addProject(code: string) {
  const res = await board.post("/api/projects", { code, name: `ระบบ ${code}` });
  expect(res.status).toBe(201);
}

async function addTicket(code: string, body: Record<string, unknown>) {
  const res = await board.post(`/api/projects/${code}/tickets`, body);
  expect(res.status).toBe(201);
  return (await res.json()).ticket;
}

describe("Ticket over REST", () => {
  test("a created Ticket gets a ref and can be read back with all its fields", async () => {
    board = await startTestBoard();
    await addProject("PAY-GW");

    const res = await board.post("/api/projects/PAY-GW/tickets", {
      title: "เชื่อม webhook ของธนาคาร",
      detail: "รับ callback แล้วอัปเดตสถานะการชำระ",
      ac: ["ตรวจลายเซ็น callback", { text: "retry เมื่อ 5xx", done: true }],
      priority: "P1",
    });
    expect(res.status).toBe(201);
    const { ticket: created } = await res.json();
    expect(created.ref).toBe("PAY-GW-1");

    const read = await board.get("/api/tickets/PAY-GW-1");
    expect(read.status).toBe(200);
    expect((await read.json()).ticket).toMatchObject({
      ref: "PAY-GW-1",
      project: "PAY-GW",
      title: "เชื่อม webhook ของธนาคาร",
      detail: "รับ callback แล้วอัปเดตสถานะการชำระ",
      ac: [
        { text: "ตรวจลายเซ็น callback", done: false },
        { text: "retry เมื่อ 5xx", done: true },
      ],
      priority: "P1",
      blockedBy: [],
      status: "queued",
    });
  });

  test("refs count up separately for each ระบบ", async () => {
    board = await startTestBoard();
    await addProject("PAY-GW");
    await addProject("HR");

    const refs = [
      (await addTicket("PAY-GW", { title: "a" })).ref,
      (await addTicket("HR", { title: "b" })).ref,
      (await addTicket("pay-gw", { title: "c" })).ref,
      (await addTicket("PAY-GW", { title: "d" })).ref,
    ];

    expect(refs).toEqual(["PAY-GW-1", "HR-1", "PAY-GW-2", "PAY-GW-3"]);
    const { tickets } = await (await board.get("/api/projects/PAY-GW/tickets")).json();
    expect(tickets.map((t: { ref: string; title: string }) => `${t.ref} ${t.title}`)).toEqual([
      "PAY-GW-1 a",
      "PAY-GW-2 c",
      "PAY-GW-3 d",
    ]);
  });

  test("Tickets and their refs survive a server restart, and numbering continues", async () => {
    board = await startTestBoard();
    await addProject("DOC");
    await addTicket("DOC", { title: "a" });
    await board.patch("/api/tickets/DOC-1", { status: "done" });

    await board.restart();

    expect((await (await board.get("/api/tickets/DOC-1")).json()).ticket.status).toBe("done");
    expect((await addTicket("DOC", { title: "b" })).ref).toBe("DOC-2");
  });

  test("a ระบบ reports progress and buckets from its Tickets, leaving drafts out", async () => {
    board = await startTestBoard();
    await addProject("INV");
    for (const status of ["draft", "draft", "queued", "queued", "in-progress", "in-review", "unclear", "done"]) {
      await addTicket("INV", { title: status, status });
    }

    const { project } = await (await board.get("/api/projects/INV")).json();

    // 6 non-draft Tickets, 1 done → 17%
    expect(project.tickets).toEqual({ total: 6, active: 3, queued: 2, done: 1, draft: 2, progress: 17 });
    const { projects } = await (await board.get("/api/projects")).json();
    expect(projects[0].tickets).toEqual(project.tickets);
  });

  test("a ระบบ with only drafts or no Tickets has 0% progress", async () => {
    board = await startTestBoard();
    await addProject("EMPTY");
    await addProject("PLAN");
    await addTicket("PLAN", { title: "x", status: "draft" });

    const empty = (await (await board.get("/api/projects/EMPTY")).json()).project.tickets;
    const plan = (await (await board.get("/api/projects/PLAN")).json()).project.tickets;

    expect(empty).toEqual({ total: 0, active: 0, queued: 0, done: 0, draft: 0, progress: 0 });
    expect(plan).toEqual({ total: 0, active: 0, queued: 0, done: 0, draft: 1, progress: 0 });
  });

  test("the owner can move a Ticket between any two statuses and every move is recorded", async () => {
    let clock = new Date("2026-12-01T09:00:00Z");
    board = await startTestBoard({ now: () => clock });
    await addProject("PAY-GW");
    await addTicket("PAY-GW", { title: "x" });

    const moves = ["done", "draft", "in-review", "queued"];
    for (const [i, status] of moves.entries()) {
      clock = new Date(`2026-12-0${i + 2}T09:00:00Z`);
      const res = await board.patch("/api/tickets/PAY-GW-1", { status });
      expect(res.status).toBe(200);
    }

    const { ticket } = await (await board.get("/api/tickets/PAY-GW-1")).json();
    expect(ticket.status).toBe("queued");
    expect(ticket.history).toEqual([
      { at: "2026-12-01T09:00:00.000Z", actor: "owner", from: null, to: "queued" },
      { at: "2026-12-02T09:00:00.000Z", actor: "owner", from: "queued", to: "done" },
      { at: "2026-12-03T09:00:00.000Z", actor: "owner", from: "done", to: "draft" },
      { at: "2026-12-04T09:00:00.000Z", actor: "owner", from: "draft", to: "in-review" },
      { at: "2026-12-05T09:00:00.000Z", actor: "owner", from: "in-review", to: "queued" },
    ]);
  });

  test("changing a Ticket counts as an update of its ระบบ", async () => {
    let clock = new Date("2026-12-01T09:00:00Z");
    board = await startTestBoard({ now: () => clock });
    await addProject("HR");
    clock = new Date("2026-12-03T09:00:00Z");
    await addTicket("HR", { title: "x" });
    expect((await (await board.get("/api/projects/HR")).json()).project.updatedAt).toBe("2026-12-03T09:00:00.000Z");

    clock = new Date("2026-12-09T09:00:00Z");
    await board.patch("/api/tickets/HR-1", { status: "in-progress" });

    expect((await (await board.get("/api/projects/HR")).json()).project.updatedAt).toBe("2026-12-09T09:00:00.000Z");
  });

  test("editing a Ticket changes its fields, AC ticks and ผู้ทำ; its ref and planner stay", async () => {
    board = await startTestBoard();
    await addProject("BI");
    await addTicket("BI", { title: "ต้นทาง" });
    await addTicket("BI", { title: "กราฟยอดขาย", ac: ["มี legend", "export PNG"] });

    const res = await board.patch("/api/tickets/BI-2", {
      title: "กราฟยอดขายรายวัน",
      detail: "แสดง 30 วันล่าสุด",
      ac: [
        { text: "มี legend", done: true },
        { text: "export PNG", done: false },
      ],
      priority: "P3",
      blockedBy: ["bi-1"],
      by: "claude-code",
    });
    expect(res.status).toBe(200);

    const { ticket } = await (await board.get("/api/tickets/BI-2")).json();
    expect(ticket).toMatchObject({
      ref: "BI-2",
      title: "กราฟยอดขายรายวัน",
      detail: "แสดง 30 วันล่าสุด",
      ac: [
        { text: "มี legend", done: true },
        { text: "export PNG", done: false },
      ],
      priority: "P3",
      blockedBy: ["BI-1"],
      plannedBy: "owner",
      by: "claude-code",
    });
    expect((await board.patch("/api/tickets/BI-2", { ref: "BI-9" })).status).toBe(400);
    expect((await board.patch("/api/tickets/BI-2", { plannedBy: "openbot" })).status).toBe(400);
  });

  test("a Ticket is blocked until every Ticket in its Blocked by is done", async () => {
    board = await startTestBoard();
    await addProject("PAY");
    await addTicket("PAY", { title: "a" });
    await addTicket("PAY", { title: "b" });
    await addTicket("PAY", { title: "c", blockedBy: ["PAY-1", "PAY-2"] });

    const blocked = async () => (await (await board.get("/api/tickets/PAY-3")).json()).ticket.blocked;
    expect(await blocked()).toBe(true);
    await board.patch("/api/tickets/PAY-1", { status: "done" });
    expect(await blocked()).toBe(true);
    await board.patch("/api/tickets/PAY-2", { status: "done" });
    expect(await blocked()).toBe(false);
  });

  test("invalid Ticket input is rejected", async () => {
    board = await startTestBoard();
    await addProject("X");
    await addTicket("X", { title: "ok" });

    const post = (body: unknown) => board.post("/api/projects/X/tickets", body);
    expect((await post({ title: "" })).status).toBe(400);
    expect((await post({ title: "a", priority: "P0" })).status).toBe(400);
    expect((await post({ title: "a", status: "blocked" })).status).toBe(400);
    expect((await post({ title: "a", ac: "not a list" })).status).toBe(400);
    expect((await post({ title: "a", blockedBy: ["X-99"] })).status).toBe(400);
    expect((await board.patch("/api/tickets/X-1", { blockedBy: ["X-1"] })).status).toBe(400);
    expect((await board.patch("/api/tickets/X-1", { status: "nope" })).status).toBe(400);

    const { tickets } = await (await board.get("/api/projects/X/tickets")).json();
    expect(tickets).toHaveLength(1);
  });

  test("the owner's Ticket and ระบบ edits show up in that ระบบ's Activity", async () => {
    board = await startTestBoard();
    await addProject("INV");
    await addProject("OTHER");
    await addTicket("INV", { title: "สแกนบาร์โค้ด" });
    await board.patch("/api/tickets/INV-1", { status: "in-progress" });
    await board.patch("/api/tickets/INV-1", { ac: [{ text: "อ่าน EAN-13", done: true }] });
    await board.patch("/api/projects/INV", { phase: "Testing / UAT", health: "At Risk" });
    await addTicket("OTHER", { title: "ไม่เกี่ยว" });

    const { activity } = await (await board.get("/api/activity?project=INV")).json();
    const texts: string[] = activity.map((e: { text: string }) => e.text).reverse();

    expect(activity.every((e: { actor: string; project: string }) => e.actor === "me" && e.project === "INV")).toBe(true);
    expect(texts).toHaveLength(4);
    expect(texts[0]).toContain("INV-1");
    expect(texts[1]).toContain("INV-1");
    expect(texts[1]).toContain("in-progress");
    expect(texts[2]).toContain("INV-1");
    expect(texts[3]).toContain("Testing / UAT");
    expect(texts[3]).toContain("At Risk");
  });

  test("Tickets of an unknown ระบบ or an unknown ref are a 404", async () => {
    board = await startTestBoard();

    expect((await board.post("/api/projects/NOPE/tickets", { title: "a" })).status).toBe(404);
    expect((await board.get("/api/projects/NOPE/tickets")).status).toBe(404);
    expect((await board.get("/api/tickets/NOPE-1")).status).toBe(404);
    expect((await board.patch("/api/tickets/NOPE-1", { status: "done" })).status).toBe(404);
  });
});

describe("the owner deletes a Ticket", () => {
  /** A real 1×1 PNG. */
  const PNG = Uint8Array.from(
    atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="),
    (c) => c.charCodeAt(0),
  );

  test("a Ticket in any status goes for good, with what hangs off it", async () => {
    board = await startTestBoard();
    await addProject("PAY-GW");
    await addTicket("PAY-GW", { title: "เชื่อม webhook" });
    await addTicket("PAY-GW", { title: "หน้าสรุปยอด", blockedBy: ["PAY-GW-1"] });
    expect((await board.patch("/api/tickets/PAY-GW-1", { status: "done" })).status).toBe(200);
    const attached = await fetch(`${board.url}/api/tickets/PAY-GW-1/attachments?name=a.png`, {
      method: "POST",
      headers: { "content-type": "image/png" },
      body: PNG,
    });
    expect(attached.status).toBe(201);
    const { attachment } = await attached.json();

    const res = await board.delete("/api/tickets/PAY-GW-1");
    expect(res.status).toBe(200);
    expect((await res.json()).ticket).toMatchObject({ ref: "PAY-GW-1", title: "เชื่อม webhook" });

    expect((await board.get("/api/tickets/PAY-GW-1")).status).toBe(404);
    expect((await board.get(`/api/attachments/${attachment.id}`)).status).toBe(404);
    const { tickets } = await (await board.get("/api/projects/PAY-GW/tickets")).json();
    expect(tickets.map((t: { ref: string }) => t.ref)).toEqual(["PAY-GW-2"]);
    expect(tickets[0].blockedBy).toEqual([]);
    const { activity } = await (await board.get("/api/activity?project=PAY-GW")).json();
    expect(activity.some((a: { text: string }) => a.text.includes("ลบ Ticket PAY-GW-1"))).toBe(true);
  });

  test("a deleted ref is never handed out again", async () => {
    board = await startTestBoard();
    await addProject("HR");
    await addTicket("HR", { title: "a" });
    await addTicket("HR", { title: "b" });
    expect((await board.delete("/api/tickets/HR-2")).status).toBe(200);
    expect((await addTicket("HR", { title: "c" })).ref).toBe("HR-3");
  });

  test("an unknown ref is 404", async () => {
    board = await startTestBoard();
    expect((await board.delete("/api/tickets/NOPE-1")).status).toBe(404);
  });
});
