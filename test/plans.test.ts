import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";
import { openEventStream, type EventStream, type SseMessage } from "./sse-helpers.ts";

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function boardWithPlanner(scope?: string) {
  board = await startTestBoard();
  await board.post("/api/projects", { code: "PAY-GW", name: "Payment Gateway" });
  return connectAgent(board, { name: "OpenBot", kind: "openbot", scope });
}

const webhookPlan = {
  project: "PAY-GW",
  title: "Webhook ธนาคาร",
  note: "คุยกันแล้วว่าทำ sandbox ก่อน",
  tickets: [
    { title: "รับ webhook จากธนาคาร", detail: "endpoint POST /webhook", ac: ["ตรวจลายเซ็น", "ตอบ 200 ภายใน 1 วิ"], priority: "P1" },
    { title: "บันทึกสถานะการชำระ", ac: ["อัปเดต order"], blockedBy: [1] },
  ],
};

async function json(path: string) {
  const res = await board.get(path);
  expect(res.status).toBe(200);
  return res.json();
}

describe("create_plan", () => {
  test("puts every Ticket in as a draft tied to the plan, planned by the Agent", async () => {
    const { token } = await boardWithPlanner();

    const res = await callTool(board, token, "create_plan", webhookPlan);

    expect(res.isError).toBeFalsy();
    const plan = res.structuredContent.plan;
    expect(plan).toMatchObject({
      project: "PAY-GW",
      title: "Webhook ธนาคาร",
      note: "คุยกันแล้วว่าทำ sandbox ก่อน",
      status: "pending",
      newProject: false,
      agent: { name: "OpenBot", kind: "openbot" },
    });
    const { tickets } = await json("/api/projects/PAY-GW/tickets");
    expect(tickets).toHaveLength(2);
    expect(tickets[0]).toMatchObject({
      ref: "PAY-GW-1",
      status: "draft",
      planId: plan.id,
      plannedBy: "OpenBot",
      priority: "P1",
      detail: "endpoint POST /webhook",
      ac: [
        { text: "ตรวจลายเซ็น", done: false },
        { text: "ตอบ 200 ภายใน 1 วิ", done: false },
      ],
    });
    // A number in blockedBy points at an earlier Ticket of the same plan (1-based).
    expect(tickets[1]).toMatchObject({ ref: "PAY-GW-2", status: "draft", blockedBy: ["PAY-GW-1"] });
    expect(plan.tickets.map((t: any) => t.ref)).toEqual(["PAY-GW-1", "PAY-GW-2"]);
  });
});

async function sendPlan(token: string, plan: Record<string, unknown> = webhookPlan) {
  const res = await callTool(board, token, "create_plan", plan);
  expect(res.isError).toBeFalsy();
  return res.structuredContent.plan;
}

async function openPlans(query = "") {
  return (await json(`/api/plans${query}`)).plans as any[];
}

async function statuses() {
  const { tickets } = await json("/api/projects/PAY-GW/tickets");
  return Object.fromEntries(tickets.map((t: any) => [t.ref, t.status]));
}

describe("create_plan (more)", () => {
  test("newProject creates the ระบบ in เฟส Idea and files the plan under it", async () => {
    const { token } = await boardWithPlanner();

    const plan = await sendPlan(token, {
      newProject: { code: "fix-app", name: "ระบบแจ้งซ่อมออนไลน์", category: "Operations" },
      title: "MVP แจ้งซ่อม",
      tickets: [{ title: "ฟอร์มแจ้งซ่อม" }],
    });

    expect(plan).toMatchObject({ project: "FIX-APP", newProject: true, status: "pending", drafts: 1 });
    const { project } = await json("/api/projects/FIX-APP");
    expect(project).toMatchObject({ name: "ระบบแจ้งซ่อมออนไลน์", phase: "Idea / Scoping", category: "Operations" });
    expect(project.tickets).toMatchObject({ total: 0, draft: 1 });
  });

  test("needs exactly one of project and newProject", async () => {
    const { token } = await boardWithPlanner();
    const neither = await callTool(board, token, "create_plan", { title: "x", tickets: [{ title: "a" }] });
    const both = await callTool(board, token, "create_plan", {
      project: "PAY-GW",
      newProject: { code: "NEW", name: "New" },
      title: "x",
      tickets: [{ title: "a" }],
    });
    expect(neither.isError).toBe(true);
    expect(both.isError).toBe(true);
    expect(await openPlans()).toEqual([]);
  });

  test("drafts stay out of progress until approved", async () => {
    const { token } = await boardWithPlanner();
    await board.post("/api/projects/PAY-GW/tickets", { title: "งานเดิม", status: "done" });

    await sendPlan(token);

    const { project } = await json("/api/projects/PAY-GW");
    expect(project.tickets).toMatchObject({ total: 1, done: 1, queued: 0, draft: 2, progress: 100 });
  });

  test("drafts are not in list_cards(queued) until approved, then follow plan order", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token, {
      project: "PAY-GW",
      title: "สองงาน",
      tickets: [{ title: "หนึ่ง" }, { title: "สอง" }],
    });
    const queued = async () =>
      (await callTool(board, token, "list_cards", { status: "queued", project: "PAY-GW" })).structuredContent.cards.map(
        (c: any) => c.ref,
      );

    expect(await queued()).toEqual([]);

    await board.post(`/api/plans/${plan.id}/order`, { refs: ["PAY-GW-2", "PAY-GW-1"] });
    await board.post(`/api/plans/${plan.id}/approve`, {});

    expect(await queued()).toEqual(["PAY-GW-2", "PAY-GW-1"]);
  });

  test("lands in the ระบบ's Activity as the Agent and opens the plan bar", async () => {
    const { token } = await boardWithPlanner();

    const plan = await sendPlan(token);

    const { activity } = await json("/api/activity?project=PAY-GW");
    expect(activity[0]).toMatchObject({ actor: "agent", agent: { name: "OpenBot" }, text: 'ส่งแผน "Webhook ธนาคาร" 2 Tickets รอตรวจ' });
    // The owner did not add these Tickets, so nothing is logged as "me".
    expect(activity.filter((a: any) => a.actor === "me")).toEqual([]);
    expect((await openPlans()).map((p) => p.id)).toEqual([plan.id]);
    expect((await openPlans("?project=PAY-GW")).map((p) => p.id)).toEqual([plan.id]);
    expect(await openPlans("?project=OTHER")).toEqual([]);
  });

  test("a read-only Agent cannot send a plan", async () => {
    const { token } = await boardWithPlanner("read");
    const res = await callTool(board, token, "create_plan", webhookPlan);
    expect(res.isError).toBe(true);
    expect(res.structuredContent.error.kind).toBe("forbidden");
  });
});

describe("approving a plan", () => {
  test("approve selected queues only those; the plan stays until no draft is left", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token);

    const res = await board.post(`/api/plans/${plan.id}/approve`, { refs: ["PAY-GW-2"] });

    expect(res.status).toBe(200);
    expect((await res.json()).plan).toMatchObject({ status: "pending", drafts: 1 });
    expect(await statuses()).toEqual({ "PAY-GW-1": "draft", "PAY-GW-2": "queued" });
    expect((await openPlans()).map((p) => p.id)).toEqual([plan.id]);

    await board.post(`/api/plans/${plan.id}/approve`, { refs: ["PAY-GW-1"] });

    expect(await statuses()).toEqual({ "PAY-GW-1": "queued", "PAY-GW-2": "queued" });
    expect((await json(`/api/plans/${plan.id}`)).plan.status).toBe("closed");
    expect(await openPlans()).toEqual([]);
  });

  test("approve all queues every draft in plan order and closes the plan", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token);

    const res = await board.post(`/api/plans/${plan.id}/approve`, {});

    expect((await res.json()).plan).toMatchObject({ status: "closed", drafts: 0 });
    expect(await statuses()).toEqual({ "PAY-GW-1": "queued", "PAY-GW-2": "queued" });
    const { project } = await json("/api/projects/PAY-GW");
    expect(project.tickets).toMatchObject({ total: 2, queued: 2, draft: 0 });
    const { activity } = await json("/api/activity?project=PAY-GW");
    expect(activity[0]).toMatchObject({ actor: "me", text: 'อนุมัติแผน "Webhook ธนาคาร" 2 Tickets เข้าคิว: PAY-GW-1, PAY-GW-2' });
  });

  test("rejects a ref that is not a draft of the plan", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token);
    await board.post("/api/projects/PAY-GW/tickets", { title: "อื่น" });

    const res = await board.post(`/api/plans/${plan.id}/approve`, { refs: ["PAY-GW-3"] });

    expect(res.status).toBe(400);
    expect(await statuses()).toMatchObject({ "PAY-GW-1": "draft", "PAY-GW-2": "draft" });
  });
});

describe("reviewing drafts", () => {
  test("the owner edits a draft's title, AC, priority and Blocked by", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token);

    const res = await board.patch("/api/tickets/PAY-GW-1", {
      title: "รับ webhook (sandbox)",
      ac: ["ตรวจลายเซ็น HMAC"],
      priority: "P2",
      blockedBy: [],
    });

    expect(res.status).toBe(200);
    const { plan: after } = await json(`/api/plans/${plan.id}`);
    expect(after.tickets[0]).toMatchObject({
      title: "รับ webhook (sandbox)",
      ac: [{ text: "ตรวจลายเซ็น HMAC", done: false }],
      priority: "P2",
      status: "draft",
    });
  });

  test("moving drafts up and down changes the plan order and the order they are queued in", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token, {
      project: "PAY-GW",
      title: "สามงาน",
      tickets: [{ title: "หนึ่ง" }, { title: "สอง" }, { title: "สาม" }],
    });

    const res = await board.post(`/api/plans/${plan.id}/order`, { refs: ["PAY-GW-3", "PAY-GW-1", "PAY-GW-2"] });

    expect(res.status).toBe(200);
    expect((await res.json()).plan.tickets.map((t: any) => t.ref)).toEqual(["PAY-GW-3", "PAY-GW-1", "PAY-GW-2"]);
    const bad = await board.post(`/api/plans/${plan.id}/order`, { refs: ["PAY-GW-3", "PAY-GW-1"] });
    expect(bad.status).toBe(400);

    await board.post(`/api/plans/${plan.id}/approve`, {});
    const { activity } = await json("/api/activity?project=PAY-GW");
    expect(activity[0].text).toEndWith("เข้าคิว: PAY-GW-3, PAY-GW-1, PAY-GW-2");
  });

  test("removing a draft deletes it, frees Tickets waiting on it, and never reuses its ref", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token);

    const res = await fetch(`${board.url}/api/plans/${plan.id}/tickets/PAY-GW-1`, { method: "DELETE" });

    expect(res.status).toBe(200);
    expect((await res.json()).plan.tickets.map((t: any) => t.ref)).toEqual(["PAY-GW-2"]);
    expect((await board.get("/api/tickets/PAY-GW-1")).status).toBe(404);
    expect((await json("/api/tickets/PAY-GW-2")).ticket).toMatchObject({ blockedBy: [], blocked: false });
    const { ticket } = await (await board.post("/api/projects/PAY-GW/tickets", { title: "ใหม่" })).json();
    expect(ticket.ref).toBe("PAY-GW-3");
  });

  test("removing the last draft closes the plan", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token, { project: "PAY-GW", title: "เดี่ยว", tickets: [{ title: "หนึ่ง" }] });

    await fetch(`${board.url}/api/plans/${plan.id}/tickets/PAY-GW-1`, { method: "DELETE" });

    expect(await openPlans()).toEqual([]);
  });

  test("a queued Ticket cannot be removed through its plan", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token);
    await board.post(`/api/plans/${plan.id}/approve`, { refs: ["PAY-GW-1"] });

    const res = await fetch(`${board.url}/api/plans/${plan.id}/tickets/PAY-GW-1`, { method: "DELETE" });

    expect(res.status).toBe(409);
  });
});

describe("send back → revise_plan", () => {
  test("sending back puts the plan in revising and the Agent reads the comment with get_plan", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token);

    const res = await board.post(`/api/plans/${plan.id}/send-back`, { comment: "แยกงานตรวจลายเซ็นออกเป็นอีกใบ" });

    expect(res.status).toBe(200);
    const read = await callTool(board, token, "get_plan", { planId: plan.id });
    expect(read.structuredContent.plan).toMatchObject({ status: "revising", feedback: "แยกงานตรวจลายเซ็นออกเป็นอีกใบ" });
    // Still on the board (the owner sees it is with the Agent), drafts still not queued.
    expect((await openPlans()).map((p) => p.status)).toEqual(["revising"]);
    const { activity } = await json("/api/activity?project=PAY-GW");
    expect(activity[0]).toMatchObject({ actor: "me", text: 'ส่งแผน "Webhook ธนาคาร" กลับให้ OpenBot แก้: แยกงานตรวจลายเซ็นออกเป็นอีกใบ' });
  });

  test("sending back needs a comment", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token);
    expect((await board.post(`/api/plans/${plan.id}/send-back`, {})).status).toBe(400);
  });

  test("revise_plan updates drafts by ref, adds new ones, and the plan is back for review", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token);
    await board.post(`/api/plans/${plan.id}/send-back`, { comment: "แยกงานตรวจลายเซ็น" });

    const res = await callTool(board, token, "revise_plan", {
      planId: plan.id,
      note: "แยกแล้ว",
      tickets: [
        { ref: "PAY-GW-1", title: "รับ webhook จากธนาคาร", ac: ["ตอบ 200 ภายใน 1 วิ"] },
        { title: "ตรวจลายเซ็น webhook", priority: "P1", blockedBy: [1] },
      ],
    });

    expect(res.isError).toBeFalsy();
    const revised = res.structuredContent.plan;
    expect(revised).toMatchObject({ status: "pending", note: "แยกแล้ว", drafts: 3 });
    expect(revised.tickets.map((t: any) => [t.ref, t.status])).toEqual([
      ["PAY-GW-1", "draft"],
      ["PAY-GW-2", "draft"],
      ["PAY-GW-3", "draft"],
    ]);
    expect(revised.tickets[0].ac).toEqual([{ text: "ตอบ 200 ภายใน 1 วิ", done: false }]);
    expect(revised.tickets[2]).toMatchObject({ title: "ตรวจลายเซ็น webhook", blockedBy: ["PAY-GW-1"], planId: plan.id });
    // Untouched fields of an updated draft stay (PAY-GW-2 keeps waiting on PAY-GW-1).
    expect(revised.tickets[1].blockedBy).toEqual(["PAY-GW-1"]);
  });

  test("revise_plan with replace drops the drafts it does not list", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token);
    await board.post(`/api/plans/${plan.id}/send-back`, { comment: "เริ่มใหม่" });

    const res = await callTool(board, token, "revise_plan", {
      planId: plan.id,
      replace: true,
      tickets: [{ title: "งานเดียวพอ" }],
    });

    expect(res.structuredContent.plan.tickets.map((t: any) => t.ref)).toEqual(["PAY-GW-3"]);
    expect((await board.get("/api/tickets/PAY-GW-1")).status).toBe(404);
  });

  test("revise_plan cannot touch a Ticket outside the plan or a closed plan", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token);
    await board.post("/api/projects/PAY-GW/tickets", { title: "ของเจ้าของ" });

    const outside = await callTool(board, token, "revise_plan", {
      planId: plan.id,
      tickets: [{ ref: "PAY-GW-3", title: "แอบแก้" }],
    });
    expect(outside.isError).toBe(true);
    expect((await json("/api/tickets/PAY-GW-3")).ticket.title).toBe("ของเจ้าของ");

    await board.post(`/api/plans/${plan.id}/approve`, {});
    const closed = await callTool(board, token, "revise_plan", { planId: plan.id, tickets: [{ title: "เพิ่ม" }] });
    expect(closed.isError).toBe(true);
    expect(closed.structuredContent.error.kind).toBe("conflict");
  });
});

describe("รอบที่ (round)", () => {
  test("a new plan is round 1, on REST and on get_plan", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token);

    expect(plan.round).toBe(1);
    expect((await json(`/api/plans/${plan.id}`)).plan.round).toBe(1);
    expect((await openPlans())[0].round).toBe(1);
    expect((await callTool(board, token, "get_plan", { planId: plan.id })).structuredContent.plan.round).toBe(1);
  });

  test("each revise_plan that answers a send-back starts the next round", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token);

    await board.post(`/api/plans/${plan.id}/send-back`, { comment: "แยกงาน" });
    expect((await json(`/api/plans/${plan.id}`)).plan.round).toBe(1);
    await callTool(board, token, "revise_plan", { planId: plan.id, tickets: [{ title: "ตรวจลายเซ็น" }] });
    expect((await json(`/api/plans/${plan.id}`)).plan.round).toBe(2);

    await board.post(`/api/plans/${plan.id}/send-back`, { comment: "อีกนิด" });
    const res = await callTool(board, token, "revise_plan", { planId: plan.id, tickets: [] });
    expect(res.structuredContent.plan.round).toBe(3);
  });

  test("a revise_plan the owner did not ask for stays in the same round", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token);

    const res = await callTool(board, token, "revise_plan", { planId: plan.id, note: "เพิ่มบริบท", tickets: [] });

    expect(res.structuredContent.plan.round).toBe(1);
  });

  test("plans saved before rounds existed get round 1, or 2 when they were already revised", async () => {
    const { token } = await boardWithPlanner();
    const fresh = await sendPlan(token);
    const revised = await sendPlan(token);
    await board.post(`/api/plans/${revised.id}/send-back`, { comment: "แก้" });
    await callTool(board, token, "revise_plan", { planId: revised.id, tickets: [] });
    const waiting = await sendPlan(token);
    await board.post(`/api/plans/${waiting.id}/send-back`, { comment: "แก้" });

    // Turn the file back into the schema before the round column, as an older board left it.
    // Undo every later migration too, or the board would run it again on a column it has.
    await board.restart({
      down: async () => {
        const db = new Database(board.dbPath);
        const { user_version } = db.query("PRAGMA user_version").get() as { user_version: number };
        // Undo the migrations from the round column on, newest first: Sprint Board fields, the UAT
        // fix round's branch (staging-uat), the Agent that holds a Ticket, run control (redesign 12),
        // messages (redesign 14), pr_ci (redesign 13), then the round column.
        for (const column of ["sprint_id", "uat_release", "prod_release", "severity", "type"]) {
          db.run(`ALTER TABLE tickets DROP COLUMN ${column}`);
        }
        db.run("DROP TABLE sprints");
        db.run("ALTER TABLE ticket_runs DROP COLUMN branch");
        db.run("ALTER TABLE tickets DROP COLUMN uat_branch");
        db.run("ALTER TABLE tickets DROP COLUMN agent_id");
        db.run("ALTER TABLE ticket_runs DROP COLUMN log_tail");
        db.run("ALTER TABLE ticket_runs DROP COLUMN stop_requested_at");
        db.run("DROP TABLE messages");
        db.run("ALTER TABLE tickets DROP COLUMN pr_ci");
        db.run("ALTER TABLE plans DROP COLUMN round");
        db.run(`PRAGMA user_version = ${user_version - 7}`);
        db.close();
      },
    });

    const rounds = Object.fromEntries((await openPlans()).map((p) => [p.id, p.round]));
    expect(rounds).toEqual({ [fresh.id]: 1, [revised.id]: 2, [waiting.id]: 1 });
  });
});

describe("live updates for plans", () => {
  const change = (type: string) => (m: SseMessage) => m.event === "change" && m.data?.type === type;
  let stream: EventStream | undefined;

  afterEach(() => {
    stream?.close();
    stream = undefined;
  });

  test("a new plan reaches open pages with a toast", async () => {
    const { token } = await boardWithPlanner();
    stream = await openEventStream(board);

    await sendPlan(token);

    const msg = await stream.next(change("plan.submitted"));
    expect(msg.data).toMatchObject({
      project: "PAY-GW",
      toast: "OpenBot ส่งแผน: Webhook ธนาคาร (2 Tickets)",
      data: { title: "Webhook ธนาคาร", status: "pending" },
    });
  });

  test("sending back pushes plan.revising (ticket 09 wakes the Agent on it)", async () => {
    const { token } = await boardWithPlanner();
    const plan = await sendPlan(token);
    stream = await openEventStream(board);

    await board.post(`/api/plans/${plan.id}/send-back`, { comment: "แก้หน่อย" });

    expect((await stream.next(change("plan.revising"))).data.data).toMatchObject({ id: plan.id, feedback: "แก้หน่อย" });
  });
});
