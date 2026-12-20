import { afterEach, describe, expect, test } from "bun:test";
import { nextRelease } from "../src/core/domain.ts";
import { startTestBoard, type TestBoard } from "./helpers.ts";

/**
 * Sprint Board 02 — what the หน้า Sprint reads: every Ticket of every ระบบ in one
 * list (`GET /api/tickets`), filtered and in board order, and "รอบใหม่วันนี้".
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function addProject(code: string) {
  expect((await board.post("/api/projects", { code, name: `ระบบ ${code}` })).status).toBe(201);
}

async function addTicket(code: string, body: Record<string, unknown> = {}) {
  const res = await board.post(`/api/projects/${code}/tickets`, { title: "งาน", ...body });
  expect(res.status).toBe(201);
  return (await res.json()).ticket;
}

async function createSprint(body: Record<string, unknown>) {
  const res = await board.post("/api/sprints", body);
  expect(res.status).toBe(201);
  return (await res.json()).sprint;
}

async function refs(query = ""): Promise<string[]> {
  const res = await board.get(`/api/tickets${query}`);
  expect(res.status).toBe(200);
  return (await res.json()).tickets.map((t: { ref: string }) => t.ref);
}

describe("nextRelease (รอบใหม่วันนี้)", () => {
  test("the first round of a day is 1", () => {
    expect(nextRelease("uat", "2026-12-20", [])).toBe("uat-2026.12.20-1");
    expect(nextRelease("prod", "2026-12-20", [null])).toBe("v2026.12.20-1");
  });

  test("N is one more than the highest round of that day and kind; other days and kinds do not count", () => {
    const labels = ["uat-2026.12.20-1", "uat-2026.12.20-3", "uat-2026.12.19-9", "v2026.12.20-7", "nonsense", null];
    expect(nextRelease("uat", "2026-12-20", labels)).toBe("uat-2026.12.20-4");
    expect(nextRelease("prod", "2026-12-20", labels)).toBe("v2026.12.20-8");
  });
});

describe("GET /api/tickets: every Ticket of every ระบบ", () => {
  test("lists Tickets of all ระบบ, ordered priority, then severity (Critical first, none last), then ref", async () => {
    board = await startTestBoard();
    await addProject("POS");
    await addProject("APP");
    await addTicket("POS", { priority: "P2" }); // POS-1
    await addTicket("POS", { priority: "P1", severity: "Low" }); // POS-2
    await addTicket("APP", { priority: "P1", severity: "Critical" }); // APP-1
    await addTicket("APP", { priority: "P1" }); // APP-2
    await addTicket("POS", { priority: "P1", severity: "Low" }); // POS-3
    for (let i = 0; i < 8; i++) await addTicket("POS", { priority: "P3" }); // POS-4 … POS-11

    expect(await refs()).toEqual([
      "APP-1",
      "POS-2",
      "POS-3",
      "APP-2",
      "POS-1",
      "POS-4",
      "POS-5",
      "POS-6",
      "POS-7",
      "POS-8",
      "POS-9",
      "POS-10",
      "POS-11",
    ]);
  });

  test("filters by ระบบ, Sprint (id, current, none), Type and Assignee (any case, none)", async () => {
    board = await startTestBoard();
    await addProject("POS");
    await addProject("APP");
    const s1 = await createSprint({ start: "2026-12-21", end: "2026-12-27" });
    const s2 = await createSprint({ start: "2026-12-28", end: "2027-01-03" });
    await addTicket("POS", { sprint: s1.id, type: "Bug", by: "Claude Code" }); // POS-1
    await addTicket("POS", { sprint: s2.id, type: "Feature" }); // POS-2
    await addTicket("APP", { sprint: s1.id, type: "Bug" }); // APP-1
    await addTicket("APP"); // APP-2

    expect(await refs("?project=POS")).toEqual(["POS-1", "POS-2"]);
    expect(await refs(`?sprint=${s1.id}`)).toEqual(["APP-1", "POS-1"]);
    expect(await refs("?sprint=none")).toEqual(["APP-2"]);
    expect(await refs("?type=Bug&project=APP")).toEqual(["APP-1"]);
    expect(await refs("?type=none")).toEqual(["APP-2"]);
    expect(await refs("?assignee=claude%20code")).toEqual(["POS-1"]);
    expect(await refs("?assignee=none")).toEqual(["APP-1", "APP-2", "POS-2"]);

    // No Sprint is active yet: the current Sprint holds nothing.
    expect(await refs("?sprint=current")).toEqual([]);
    expect((await board.post(`/api/sprints/${s2.id}/start`, {})).status).toBe(200);
    expect(await refs("?sprint=current")).toEqual(["POS-2"]);
  });

  test("an unknown ระบบ, Sprint or Type is refused", async () => {
    board = await startTestBoard();
    expect((await board.get("/api/tickets?project=NOPE")).status).toBe(404);
    expect((await board.get("/api/tickets?sprint=99")).status).toBe(404);
    expect((await board.get("/api/tickets?type=Epic")).status).toBe(400);
  });
});
