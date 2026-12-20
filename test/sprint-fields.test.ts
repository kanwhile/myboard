import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";

/**
 * Sprint Board 01 — the new Ticket fields (Sprint, รอบ UAT, รอบ Prod, Severity, Type, Assignee)
 * through the owner's REST API.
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

async function ticket(ref: string) {
  return (await (await board.get(`/api/tickets/${ref}`)).json()).ticket;
}

async function activity(project: string): Promise<string[]> {
  const { activity } = await (await board.get(`/api/activity?project=${project}`)).json();
  return activity.map((a: { text: string }) => a.text);
}

describe("new fields on a Ticket", () => {
  test("a Ticket that never set them shows every new field as null", async () => {
    board = await startTestBoard();
    await addProject("POS");
    await addTicket("POS");

    expect(await ticket("POS-1")).toMatchObject({
      sprint: null,
      uatRelease: null,
      prodRelease: null,
      severity: null,
      type: null,
      by: "",
    });
  });

  test("the owner sets and clears Type, Severity and both releases without moving the status", async () => {
    board = await startTestBoard();
    await addProject("POS");
    await addTicket("POS", { status: "in-review" });

    const res = await board.patch("/api/tickets/POS-1", {
      type: "Bug",
      severity: "High",
      uatRelease: "uat-2026.12.20-1",
      prodRelease: "v2026.12.21-2",
    });
    expect(res.status).toBe(200);
    const set = await ticket("POS-1");
    expect(set).toMatchObject({
      type: "Bug",
      severity: "High",
      uatRelease: "uat-2026.12.20-1",
      prodRelease: "v2026.12.21-2",
      status: "in-review",
    });
    expect(set.history).toHaveLength(1);

    await board.patch("/api/tickets/POS-1", { type: null, severity: null, uatRelease: null, prodRelease: null });
    expect(await ticket("POS-1")).toMatchObject({ type: null, severity: null, uatRelease: null, prodRelease: null });
  });

  test("a new Ticket may carry the new fields", async () => {
    board = await startTestBoard();
    await addProject("POS");
    const t = await addTicket("POS", { type: "Feature", severity: "Low", uatRelease: "uat-2026.01.31-3" });
    expect(t).toMatchObject({ type: "Feature", severity: "Low", uatRelease: "uat-2026.01.31-3", prodRelease: null });
  });

  test.each([
    [{ type: "Epic" }],
    [{ severity: "Blocker" }],
    [{ uatRelease: "uat-2026.02.30-1" }],
    [{ uatRelease: "uat-2026.12.20-0" }],
    [{ uatRelease: "v2026.12.20-1" }],
    [{ uatRelease: "uat-2026.12.20" }],
    [{ prodRelease: "v2026.13.01-1" }],
    [{ prodRelease: "uat-2026.12.20-1" }],
    [{ prodRelease: "v2026.12.20-1 password=hunter2" }],
  ])("refuses %j", async (patch) => {
    board = await startTestBoard();
    await addProject("POS");
    await addTicket("POS");
    const res = await board.patch("/api/tickets/POS-1", patch);
    expect(res.status).toBe(400);
  });

  test("each changed field is one Activity line; history keeps status changes only", async () => {
    board = await startTestBoard();
    await addProject("POS");
    await addTicket("POS");

    await board.patch("/api/tickets/POS-1", { type: "Bug", severity: "Critical", uatRelease: "uat-2026.12.20-1", by: "Claude Code" });

    const lines = await activity("POS");
    expect(lines).toContain("POS-1 Type → Bug");
    expect(lines).toContain("POS-1 Severity → Critical");
    expect(lines).toContain("POS-1 → รอบ UAT uat-2026.12.20-1");
    expect(lines).toContain("POS-1 Assignee → Claude Code");
    expect((await ticket("POS-1")).history).toHaveLength(1);

    await board.patch("/api/tickets/POS-1", { type: "Bug", uatRelease: null });
    const after = await activity("POS");
    expect(after.filter((l) => l === "POS-1 Type → Bug")).toHaveLength(1);
    expect(after).toContain("POS-1 ถอดรอบ UAT");
  });
});
