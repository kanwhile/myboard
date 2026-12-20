import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";

/** Sprint Board 01 — what Agents see and set through MCP: set_card_fields, list_sprints, list_cards filters. */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function setup() {
  board = await startTestBoard();
  await board.post("/api/projects", { code: "POS", name: "POS" });
  await board.post("/api/projects", { code: "HR", name: "HR" });
  return connectAgent(board, { name: "Claude Code" });
}

async function addTicket(code: string, body: Record<string, unknown> = {}) {
  const res = await board.post(`/api/projects/${code}/tickets`, { title: "งาน", ...body });
  expect(res.status).toBe(201);
  return (await res.json()).ticket;
}

async function createSprint(body: Record<string, unknown>) {
  return (await (await board.post("/api/sprints", body)).json()).sprint;
}

async function tool(token: string, name: string, args: Record<string, unknown> = {}) {
  const result = await callTool(board, token, name, args);
  if (result.isError) throw new Error(`${name}: ${result.content[0]?.text}`);
  return result.structuredContent;
}

async function toolError(token: string, name: string, args: Record<string, unknown> = {}) {
  const result = await callTool(board, token, name, args);
  expect(result.isError).toBe(true);
  return result.structuredContent.error as { kind: string; message: string };
}

const refs = (cards: { ref: string }[]) => cards.map((c) => c.ref);
const ticket = async (ref: string) => (await (await board.get(`/api/tickets/${ref}`)).json()).ticket;

describe("set_card_fields", () => {
  test("sets and clears any of the new fields and the Assignee, without touching the status", async () => {
    const { token } = await setup();
    const s = await createSprint({ start: "2026-12-21", end: "2026-12-27" });
    await board.post(`/api/sprints/${s.id}/start`, {});
    await addTicket("POS", { status: "in-review" });

    const { card } = await tool(token, "set_card_fields", {
      ref: "pos-1",
      sprint: "current",
      uatRelease: "uat-2026.12.20-2",
      prodRelease: "v2026.12.22-1",
      severity: "Medium",
      type: "Task",
      assignee: "OpenCode",
    });
    expect(card).toMatchObject({
      ref: "POS-1",
      status: "in-review",
      sprint: { id: s.id, name: s.name },
      uatRelease: "uat-2026.12.20-2",
      prodRelease: "v2026.12.22-1",
      severity: "Medium",
      type: "Task",
      by: "OpenCode",
    });
    expect(card.history).toHaveLength(1);

    const cleared = (await tool(token, "set_card_fields", { ref: "POS-1", sprint: null, uatRelease: null, assignee: null })).card;
    expect(cleared).toMatchObject({ sprint: null, uatRelease: null, prodRelease: "v2026.12.22-1", by: "", status: "in-review" });
  });

  test("each change is one Activity line in the Agent's name", async () => {
    const { token } = await setup();
    await createSprint({ name: "Sprint 5", start: "2026-12-21", end: "2026-12-27" });
    await addTicket("POS");

    await tool(token, "set_card_fields", { ref: "POS-1", sprint: "Sprint 5", type: "Bug" });

    const { activity } = await (await board.get("/api/activity?project=POS&actor=agent")).json();
    const texts: string[] = activity.map((a: { text: string }) => a.text);
    expect(texts).toHaveLength(2);
    expect(texts).toContain("POS-1 → Sprint 5");
    expect(texts).toContain("POS-1 Type → Bug");
  });

  test("refuses status, an empty call, a closed Sprint, bad values and a read-only Agent", async () => {
    const { token } = await setup();
    const s = await createSprint({ start: "2026-12-21", end: "2026-12-27" });
    await board.post(`/api/sprints/${s.id}/start`, {});
    await board.post(`/api/sprints/${s.id}/close`, { moveTo: null });
    await addTicket("POS");

    expect((await toolError(token, "set_card_fields", { ref: "POS-1", status: "done" })).kind).toBe("invalid");
    expect((await toolError(token, "set_card_fields", { ref: "POS-1" })).kind).toBe("invalid");
    expect((await toolError(token, "set_card_fields", { ref: "POS-1", sprint: s.id })).kind).toBe("conflict");
    expect((await toolError(token, "set_card_fields", { ref: "POS-1", sprint: "current" })).kind).toBe("not-found");
    expect((await toolError(token, "set_card_fields", { ref: "POS-1", uatRelease: "uat-2026.02.29-1" })).kind).toBe("invalid");
    expect((await toolError(token, "set_card_fields", { ref: "POS-1", severity: "Urgent" })).kind).toBe("invalid");
    expect((await ticket("POS-1")).status).toBe("queued");

    const reader = await connectAgent(board, { name: "Reader", scope: "read" });
    expect((await toolError(reader.token, "set_card_fields", { ref: "POS-1", type: "Bug" })).kind).toBe("forbidden");
  });
});

describe("the status machine stays as it was", () => {
  test("an Agent still cannot set done or on-staging, whatever releases the Ticket carries", async () => {
    const { token } = await setup();
    await addTicket("POS", { uatRelease: "uat-2026.12.20-1", prodRelease: "v2026.12.21-1" });
    await tool(token, "set_card_status", { ref: "POS-1", status: "in-progress" });
    await tool(token, "set_card_status", { ref: "POS-1", status: "in-review" });

    for (const status of ["done", "on-staging"]) {
      expect((await toolError(token, "set_card_status", { ref: "POS-1", status })).kind).toBe("conflict");
    }
    await tool(token, "set_card_fields", { ref: "POS-1", uatRelease: "uat-2026.12.21-1", prodRelease: "v2026.12.22-1" });
    expect((await ticket("POS-1")).status).toBe("in-review");
  });

  test("picking up still names the Agent only when the Assignee is empty", async () => {
    const { token } = await setup();
    await addTicket("POS", { by: "OpenCode" });
    await addTicket("POS");

    await tool(token, "set_card_status", { ref: "POS-1", status: "in-progress" });
    await tool(token, "set_card_status", { ref: "POS-2", status: "in-progress" });
    expect((await ticket("POS-1")).by).toBe("OpenCode");
    expect((await ticket("POS-2")).by).toBe("Claude Code");
  });
});

describe("list_sprints", () => {
  test("lists every Sprint and the current one", async () => {
    const { token } = await setup();
    expect(await tool(token, "list_sprints")).toEqual({ sprints: [], current: null });

    const a = await createSprint({ start: "2026-12-21", end: "2026-12-27" });
    await createSprint({ start: "2026-12-28", end: "2027-01-03" });
    await board.post(`/api/sprints/${a.id}/start`, {});

    const got = await tool(token, "list_sprints");
    expect(got.sprints.map((s: { name: string }) => s.name)).toEqual(["Sprint 1 (21–27 ธ.ค.)", "Sprint 2 (28 ธ.ค.–3 ม.ค.)"]);
    expect(got.current).toMatchObject({ id: a.id, state: "active" });
  });
});

describe("list_cards filters", () => {
  test("by Sprint (id, exact name or current), Assignee and Type, on top of status", async () => {
    const { token } = await setup();
    const a = await createSprint({ name: "Sprint 5", start: "2026-12-21", end: "2026-12-27" });
    const b = await createSprint({ name: "Sprint 6", start: "2026-12-28", end: "2027-01-03" });
    await board.post(`/api/sprints/${a.id}/start`, {});
    await addTicket("POS", { sprint: a.id, type: "Bug", by: "OpenCode" }); // POS-1
    await addTicket("POS", { sprint: b.id, type: "Bug" }); // POS-2
    await addTicket("HR", { sprint: a.id, type: "Feature", by: "OpenCode" }); // HR-1
    await addTicket("HR", { type: "Bug", by: "Claude Code" }); // HR-2

    const list = async (args: Record<string, unknown>) => refs((await tool(token, "list_cards", { status: "queued", ...args })).cards);
    expect(await list({ sprint: "current" })).toEqual(["POS-1", "HR-1"]);
    expect(await list({ sprint: "Sprint 6" })).toEqual(["POS-2"]);
    expect(await list({ sprint: b.id })).toEqual(["POS-2"]);
    expect(await list({ assignee: "opencode" })).toEqual(["POS-1", "HR-1"]);
    expect(await list({ type: "Bug" })).toEqual(["POS-1", "POS-2", "HR-2"]);
    expect(await list({ type: "Bug", sprint: "current", project: "POS" })).toEqual(["POS-1"]);
    expect(await list({})).toEqual(["POS-1", "POS-2", "HR-1", "HR-2"]);

    expect((await toolError(token, "list_cards", { status: "queued", type: "Epic" })).kind).toBe("invalid");
    expect((await toolError(token, "list_cards", { status: "queued", sprint: "ไม่มี" })).kind).toBe("not-found");
  });

  test("the queue still leaves out blocked Tickets when filtered", async () => {
    const { token } = await setup();
    await addTicket("POS", { type: "Bug" });
    await addTicket("POS", { type: "Bug", blockedBy: ["POS-1"] });
    const { cards } = await tool(token, "list_cards", { status: "queued", type: "Bug" });
    expect(refs(cards)).toEqual(["POS-1"]);
  });

  test("current with no active Sprint lists nothing", async () => {
    const { token } = await setup();
    await addTicket("POS");
    expect((await tool(token, "list_cards", { status: "queued", sprint: "current" })).cards).toEqual([]);
    expect((await tool(token, "list_cards", { status: "queued", sprint: " current " })).cards).toEqual([]);
  });
});

describe("plans carry the new fields", () => {
  test("create_plan and revise_plan set Sprint, releases, Severity, Type and Assignee on drafts", async () => {
    const { token } = await setup();
    const s = await createSprint({ name: "Sprint 5", start: "2026-12-21", end: "2026-12-27" });
    await board.post(`/api/sprints/${s.id}/start`, {});

    const { plan } = await tool(token, "create_plan", {
      project: "POS",
      title: "บั๊กหน้าเงินสด",
      tickets: [
        {
          title: "ปัดเศษผิด",
          type: "Bug",
          severity: "High",
          sprint: "current",
          uatRelease: "uat-2026.12.22-1",
          prodRelease: "v2026.12.23-1",
          assignee: "Claude Code",
        },
        { title: "เขียนคู่มือ", type: "Docs" },
      ],
    });
    expect(plan.tickets[0]).toMatchObject({
      status: "draft",
      type: "Bug",
      severity: "High",
      sprint: { id: s.id, name: "Sprint 5" },
      uatRelease: "uat-2026.12.22-1",
      prodRelease: "v2026.12.23-1",
      by: "Claude Code",
    });
    expect(plan.tickets[1]).toMatchObject({ type: "Docs", severity: null, sprint: null, by: "" });

    await board.post(`/api/plans/${plan.id}/send-back`, { comment: "ไม่ต้องใส่ Sprint" });
    const revised = (
      await tool(token, "revise_plan", {
        planId: plan.id,
        tickets: [{ ref: plan.tickets[0].ref, title: "ปัดเศษผิด", sprint: null, severity: "Critical", assignee: null }],
      })
    ).plan;
    expect(revised.tickets[0]).toMatchObject({ sprint: null, severity: "Critical", type: "Bug", by: "" });
  });

  test("revise_plan writes one Activity line in the Agent's name per field it changes on a draft", async () => {
    const { token } = await setup();
    await createSprint({ name: "Sprint 5", start: "2026-12-21", end: "2026-12-27" });
    const { plan } = await tool(token, "create_plan", { project: "POS", title: "แผน", tickets: [{ title: "งาน", type: "Bug" }] });
    const ref = plan.tickets[0].ref;

    await tool(token, "revise_plan", {
      planId: plan.id,
      tickets: [{ ref, title: "งาน", sprint: "Sprint 5", severity: "High", type: "Bug", assignee: "OpenCode" }],
    });

    const { activity } = await (await board.get("/api/activity?project=POS&actor=agent")).json();
    const texts: string[] = activity.map((a: { text: string }) => a.text);
    expect(texts.filter((t) => t.startsWith(`${ref} `))).toEqual(
      expect.arrayContaining([`${ref} → Sprint 5`, `${ref} Severity → High`, `${ref} Assignee → OpenCode`]),
    );
    expect(texts.filter((t) => t.startsWith(`${ref} `))).toHaveLength(3);
  });

  test("a bad field in a plan refuses the whole plan", async () => {
    const { token } = await setup();
    const err = await toolError(token, "create_plan", {
      project: "POS",
      title: "x",
      tickets: [{ title: "a" }, { title: "b", uatRelease: "uat-2026.12.32-1" }],
    });
    expect(err.kind).toBe("invalid");
    expect((await (await board.get("/api/projects/POS/tickets")).json()).tickets).toEqual([]);
  });
});
