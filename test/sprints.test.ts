import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";

/** Sprint Board 01 — Sprints, shared by every ระบบ: the owner creates, edits, starts and closes them. */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function createSprint(body: Record<string, unknown>) {
  const res = await board.post("/api/sprints", body);
  expect(res.status).toBe(201);
  return (await res.json()).sprint;
}

async function addTicket(code: string, body: Record<string, unknown> = {}) {
  const res = await board.post(`/api/projects/${code}/tickets`, { title: "งาน", ...body });
  expect(res.status).toBe(201);
  return (await res.json()).ticket;
}

const ticket = async (ref: string) => (await (await board.get(`/api/tickets/${ref}`)).json()).ticket;
const sprints = async () => (await (await board.get("/api/sprints")).json());

/** Only an active Sprint can close. */
async function startAndClose(id: number) {
  expect((await board.post(`/api/sprints/${id}/start`, {})).status).toBe(200);
  expect((await board.post(`/api/sprints/${id}/close`, { moveTo: null })).status).toBe(200);
}

describe("creating and editing Sprints", () => {
  test("a new Sprint is planned and named Sprint N (d–d MMM), counting on from the highest N", async () => {
    board = await startTestBoard();

    const first = await createSprint({ start: "2026-12-21", end: "2026-12-27" });
    expect(first).toMatchObject({ name: "Sprint 1 (21–27 ธ.ค.)", start: "2026-12-21", end: "2026-12-27", state: "planned" });

    await createSprint({ name: "Sprint 7 (ทีมใหม่)", start: "2026-12-28", end: "2027-01-03" });
    const next = await createSprint({ start: "2026-12-28", end: "2027-01-03" });
    expect(next.name).toBe("Sprint 8 (28 ธ.ค.–3 ม.ค.)");
  });

  test("the owner edits name and dates; bad dates and duplicate names are refused", async () => {
    board = await startTestBoard();
    const s = await createSprint({ start: "2026-12-21", end: "2026-12-27" });

    const res = await board.patch(`/api/sprints/${s.id}`, { name: "Sprint 1 ปีใหม่", end: "2026-12-31" });
    expect(res.status).toBe(200);
    expect((await res.json()).sprint).toMatchObject({ name: "Sprint 1 ปีใหม่", end: "2026-12-31" });

    expect((await board.post("/api/sprints", { start: "2026-12-27", end: "2026-12-21" })).status).toBe(400);
    expect((await board.post("/api/sprints", { start: "2026-02-30", end: "2026-03-02" })).status).toBe(400);
    expect((await board.post("/api/sprints", { name: "Sprint 1 ปีใหม่", start: "2027-01-01", end: "2027-01-07" })).status).toBe(409);
    expect((await board.patch("/api/sprints/999", { name: "x" })).status).toBe(404);
  });
});

describe("starting and closing", () => {
  test("only one Sprint is active at a time; it is the current Sprint", async () => {
    board = await startTestBoard();
    const a = await createSprint({ start: "2026-12-21", end: "2026-12-27" });
    const b = await createSprint({ start: "2026-12-28", end: "2027-01-03" });
    expect((await sprints()).current).toBeNull();

    expect((await board.post(`/api/sprints/${a.id}/start`, {})).status).toBe(200);
    expect((await sprints()).current).toMatchObject({ id: a.id, state: "active" });
    expect((await board.post(`/api/sprints/${b.id}/start`, {})).status).toBe(409);

    await board.post(`/api/sprints/${a.id}/close`, { moveTo: null });
    expect((await board.post(`/api/sprints/${b.id}/start`, {})).status).toBe(200);
    const all = await sprints();
    expect(all.current.id).toBe(b.id);
    expect(all.sprints.map((s: { state: string }) => s.state)).toEqual(["closed", "active"]);
    expect((await board.post(`/api/sprints/${a.id}/start`, {})).status).toBe(409);
  });

  test("closing keeps done Tickets in the Sprint and moves the rest to the Sprint the owner picked", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "POS", name: "POS" });
    const a = await createSprint({ start: "2026-12-21", end: "2026-12-27" });
    const b = await createSprint({ start: "2026-12-28", end: "2027-01-03" });
    await addTicket("POS", { sprint: a.id, status: "done" });
    await addTicket("POS", { sprint: a.id, status: "in-review" });
    await addTicket("POS", { sprint: "Sprint 1 (21–27 ธ.ค.)" });
    await board.post(`/api/sprints/${a.id}/start`, {});

    const res = await board.post(`/api/sprints/${a.id}/close`, { moveTo: b.id });
    expect(res.status).toBe(200);
    expect((await res.json()).moved).toEqual(["POS-2", "POS-3"]);
    expect((await ticket("POS-1")).sprint).toEqual({ id: a.id, name: a.name });
    expect((await ticket("POS-2")).sprint).toEqual({ id: b.id, name: b.name });
    expect((await ticket("POS-2")).status).toBe("in-review");

    const { activity } = await (await board.get("/api/activity?actor=me")).json();
    expect(activity.map((x: { text: string }) => x.text)).toContain(`ปิด ${a.name} — ย้าย POS-2, POS-3 ไป ${b.name}`);
  });

  test("closing may take unfinished Tickets out of any Sprint; it cannot move them to a closed one", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "POS", name: "POS" });
    const a = await createSprint({ start: "2026-12-21", end: "2026-12-27" });
    const old = await createSprint({ start: "2026-12-14", end: "2026-12-20" });
    await startAndClose(old.id);
    await addTicket("POS", { sprint: a.id });
    await board.post(`/api/sprints/${a.id}/start`, {});

    expect((await board.post(`/api/sprints/${a.id}/close`, {})).status).toBe(400);
    expect((await board.post(`/api/sprints/${a.id}/close`, { moveTo: old.id })).status).toBe(409);
    expect((await board.post(`/api/sprints/${a.id}/close`, { moveTo: a.id })).status).toBe(400);
    expect((await board.post(`/api/sprints/${a.id}/close`, { moveTo: null })).status).toBe(200);
    expect((await ticket("POS-1")).sprint).toBeNull();
    expect((await board.post(`/api/sprints/${a.id}/close`, { moveTo: null })).status).toBe(409);
  });

  test("a planned Sprint cannot be closed: it goes planned → active → closed", async () => {
    board = await startTestBoard();
    const s = await createSprint({ start: "2026-12-21", end: "2026-12-27" });

    const res = await board.post(`/api/sprints/${s.id}/close`, { moveTo: null });
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain("ยังไม่เริ่ม");
    expect((await sprints()).sprints[0].state).toBe("planned");
  });

  test("a closed Sprint cannot be edited", async () => {
    board = await startTestBoard();
    const s = await createSprint({ start: "2026-12-21", end: "2026-12-27" });
    await startAndClose(s.id);

    const res = await board.patch(`/api/sprints/${s.id}`, { name: "ชื่อใหม่" });
    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain("ปิดแล้ว");
    expect((await sprints()).sprints[0].name).toBe(s.name);
  });

  test("a Ticket cannot be put in a closed Sprint", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "POS", name: "POS" });
    const a = await createSprint({ start: "2026-12-21", end: "2026-12-27" });
    await startAndClose(a.id);
    await addTicket("POS");

    expect((await board.patch("/api/tickets/POS-1", { sprint: a.id })).status).toBe(409);
    expect((await board.patch("/api/tickets/POS-1", { sprint: "ไม่มีชื่อนี้" })).status).toBe(404);
  });

  test("the owner puts a Ticket in the current Sprint and takes it out, one Activity line each", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "POS", name: "POS" });
    const a = await createSprint({ start: "2026-12-21", end: "2026-12-27" });
    await board.post(`/api/sprints/${a.id}/start`, {});
    await addTicket("POS");

    await board.patch("/api/tickets/POS-1", { sprint: "current" });
    expect((await ticket("POS-1")).sprint).toEqual({ id: a.id, name: a.name });
    await board.patch("/api/tickets/POS-1", { sprint: null });
    expect((await ticket("POS-1")).sprint).toBeNull();

    const { activity } = await (await board.get("/api/activity?project=POS")).json();
    const texts = activity.map((x: { text: string }) => x.text);
    expect(texts).toContain(`POS-1 → ${a.name}`);
    expect(texts).toContain(`POS-1 ออกจาก ${a.name}`);
  });
});

describe("moving many Tickets to another รอบ UAT", () => {
  test("sets the รอบ UAT on every Ticket named, leaves statuses alone, one Activity line per ระบบ", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "POS", name: "POS" });
    await board.post("/api/projects", { code: "HR", name: "HR" });
    await addTicket("POS", { uatRelease: "uat-2026.12.20-1", status: "on-staging" });
    await addTicket("POS", { uatRelease: "uat-2026.12.20-1" });
    await addTicket("HR", { uatRelease: "uat-2026.12.20-1" });

    const res = await board.post("/api/uat-releases/move", { refs: ["pos-1", "POS-2", "HR-1"], to: "uat-2026.12.21-1" });
    expect(res.status).toBe(200);
    expect((await res.json()).tickets.map((t: { uatRelease: string }) => t.uatRelease)).toEqual([
      "uat-2026.12.21-1",
      "uat-2026.12.21-1",
      "uat-2026.12.21-1",
    ]);
    expect((await ticket("POS-1")).status).toBe("on-staging");
    const { activity } = await (await board.get("/api/activity?project=POS")).json();
    expect(activity.map((x: { text: string }) => x.text)).toContain("ย้าย POS-1, POS-2 ไปรอบ UAT uat-2026.12.21-1");

    expect((await board.post("/api/uat-releases/move", { refs: ["POS-1"], to: "uat-2026.13.01-1" })).status).toBe(400);
    expect((await board.post("/api/uat-releases/move", { refs: [], to: "uat-2026.12.21-1" })).status).toBe(400);
    expect((await board.post("/api/uat-releases/move", { refs: ["POS-9"], to: "uat-2026.12.21-1" })).status).toBe(404);
  });
});
