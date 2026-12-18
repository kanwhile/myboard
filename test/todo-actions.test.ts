import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pageBundle, startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool } from "./agent-helpers.ts";

/**
 * Redesign ticket 14 — the owner cancels a todo, deletes their own todo, adds a
 * comment when approving, and leaves a message for an Agent (on a todo or a
 * Ticket) that wakes it and that it reads with `get_messages`.
 * Never the real openbot-cli: the Agent's dispatch is a fake that records its argv.
 */

let board: TestBoard;
let fakeDir = "";

afterEach(async () => {
  await board?.stop();
  if (fakeDir) rmSync(fakeDir, { recursive: true, force: true });
  fakeDir = "";
});

function fakeCli(): string {
  fakeDir = mkdtempSync(join(tmpdir(), "devboard-msg-"));
  const path = join(fakeDir, "openbot-cli");
  writeFileSync(path, ["#!/bin/sh", `printf '%s\\0' "$@" > "${fakeDir}/call-$$"`, "exit 0"].join("\n"));
  chmodSync(path, 0o755);
  return path;
}

function calls(): string[][] {
  if (!fakeDir || !existsSync(fakeDir)) return [];
  return readdirSync(fakeDir)
    .filter((f) => f.startsWith("call-"))
    .map((f) => readFileSync(join(fakeDir, f), "utf8").split("\0").slice(0, -1));
}

async function until<T>(probe: () => Promise<T | undefined> | T | undefined, what: string): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const v = await probe();
    if (v !== undefined) return v;
    await Bun.sleep(30);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** A board with PAY-GW, Ticket PAY-GW-1 and an Agent "OpenBot" that the board can wake. */
async function setup(opts: { wakes?: boolean } = {}) {
  board = await startTestBoard();
  await board.post("/api/projects", { code: "PAY-GW", name: "Payment Gateway" });
  await board.post("/api/projects/PAY-GW/tickets", { title: "webhook ธนาคาร" }); // PAY-GW-1
  const dispatch = opts.wakes === false ? undefined : [fakeCli(), "run", "openbot"];
  const res = await board.post("/api/agents", { name: "OpenBot", kind: "openbot", dispatch });
  const { agent, token } = await res.json();
  await callTool(board, token, "heartbeat", { status: "working", project: "PAY-GW" });
  return { id: agent.id as string, token: token as string };
}

const secretRequest = {
  type: "secret",
  project: "PAY-GW",
  ticket: "PAY-GW-1",
  title: "ใส่ BANK_SANDBOX_API_KEY ใน .env",
  where: { file: "~/Sites/pay-gw/.env", variable: "BANK_SANDBOX_API_KEY" },
  blocking: true,
};

async function fileTodo(token: string, input: Record<string, unknown> = secretRequest): Promise<number> {
  const res = await callTool(board, token, "request_from_me", input);
  expect(res.isError).toBeFalsy();
  return res.structuredContent.request.id;
}

async function agentState(id: string) {
  const { agents } = await (await board.get("/api/agents")).json();
  return agents.find((a: any) => a.id === id);
}

async function activityTexts(project = "PAY-GW"): Promise<string[]> {
  const { activity } = await (await board.get(`/api/activity?project=${project}`)).json();
  return activity.map((a: any) => a.text);
}

describe("cancel a todo", () => {
  test("the todo is cancelled, the waiting Agent goes back to work and is woken knowing it was cancelled", async () => {
    const { id: agentId, token } = await setup();
    const id = await fileTodo(token);
    expect((await agentState(agentId)).status).toBe("waiting");

    const res = await board.post(`/api/requests/${id}/cancel`, { reason: "ใช้ mock แทน" });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.request).toMatchObject({ id, status: "cancelled", answer: "ยกเลิก: ใช้ mock แทน" });
    expect(body.request.resolvedAt).toBeString();
    expect(body.agent).toMatchObject({ id: agentId, status: "working" });

    const seen = await callTool(board, token, "get_request", { id });
    expect(seen.structuredContent.request).toMatchObject({ status: "cancelled", answer: "ยกเลิก: ใช้ mock แทน" });

    const [argv] = await until(() => (calls().length ? calls() : undefined), "wake call");
    expect(argv!.slice(0, 2)).toEqual(["run", "openbot"]);
    expect(argv![2]).toContain(`ยกเลิก todo #${id}`);
    expect(argv![2]).toContain("ใช้ mock แทน");
    expect(argv![2]).toContain(`get_request(${id})`);
    expect(argv!.slice(3)).toEqual(["--id", `todo-${id}-cancelled`]);
    expect(await activityTexts()).toContain("ใส่ BANK_SANDBOX_API_KEY ใน .env → ยกเลิก: ใช้ mock แทน");
  });

  test("a reason is optional; the todo leaves the open list and counts", async () => {
    const { token } = await setup({ wakes: false });
    const id = await fileTodo(token);

    const res = await board.post(`/api/requests/${id}/cancel`, {});

    expect((await res.json()).request).toMatchObject({ status: "cancelled", answer: "ยกเลิก" });
    expect((await (await board.get("/api/requests?status=open")).json()).requests).toEqual([]);
    expect((await (await board.get("/api/requests?status=cancelled")).json()).requests).toHaveLength(1);
    expect(await (await board.get("/api/requests/summary")).json()).toMatchObject({ open: 0, blocking: 0 });
  });

  test("a closed todo cannot be cancelled, and the body takes no other field", async () => {
    const { token } = await setup({ wakes: false });
    const id = await fileTodo(token);

    expect((await board.post(`/api/requests/${id}/cancel`, { value: "sk-123" })).status).toBe(400);
    expect((await board.post(`/api/requests/${id}/cancel`, {})).status).toBe(200);
    expect((await board.post(`/api/requests/${id}/cancel`, {})).status).toBe(409);
    expect((await board.post(`/api/requests/${id}/resolve`, {})).status).toBe(409);
    expect((await board.post(`/api/requests/999/cancel`, {})).status).toBe(404);
  });

  test("the Agent stays waiting while another blocking todo is open, and is not woken", async () => {
    const { id: agentId, token } = await setup();
    const first = await fileTodo(token);
    await fileTodo(token, { ...secretRequest, title: "ใส่ BANK_SECRET", where: { file: ".env", variable: "BANK_SECRET" } });

    const res = await board.post(`/api/requests/${first}/cancel`, {});

    expect((await res.json()).agent).toBeNull();
    expect((await agentState(agentId)).status).toBe("waiting");
    await Bun.sleep(150);
    expect(calls()).toEqual([]);
  });

  test("cancelling a PR review todo does not close the Ticket or request changes", async () => {
    const { token } = await setup({ wakes: false });
    await callTool(board, token, "set_card_status", { ref: "PAY-GW-1", status: "in-progress" });
    await callTool(board, token, "set_card_pr", { ref: "PAY-GW-1", number: 7, url: "https://github.com/o/r/pull/7", state: "OPEN" });
    await callTool(board, token, "set_card_status", { ref: "PAY-GW-1", status: "in-review" });
    const { requests } = await (await board.get("/api/requests?status=open")).json();
    const review = requests.find((r: any) => r.ticket === "PAY-GW-1" && r.type === "approve");

    expect((await board.post(`/api/requests/${review.id}/cancel`, {})).status).toBe(200);

    const { ticket } = await (await board.get("/api/tickets/PAY-GW-1")).json();
    expect(ticket.status).toBe("in-review");
    expect(ticket.pr.state).toBe("OPEN");
  });
});

describe("delete the owner's own todo", () => {
  test("the owner's todo is gone, open or done", async () => {
    await setup({ wakes: false });
    const open = (await (await board.post("/api/requests", { title: "โทรหาฝ่ายคลัง" })).json()).request;
    const done = (await (await board.post("/api/requests", { title: "ส่งเอกสาร" })).json()).request;
    await board.post(`/api/requests/${done.id}/resolve`, {});

    for (const r of [open, done]) {
      const res = await board.delete(`/api/requests/${r.id}`);
      expect(res.status).toBe(200);
      expect((await res.json()).deleted).toBe(r.id);
      expect((await board.get(`/api/requests/${r.id}`)).status).toBe(404);
    }
    expect((await (await board.get("/api/requests")).json()).requests).toEqual([]);
  });

  test("an Agent's todo cannot be deleted (cancel it instead)", async () => {
    const { token } = await setup({ wakes: false });
    const id = await fileTodo(token, { type: "manual", project: "PAY-GW", title: "ตั้ง webhook ใน console ธนาคาร" });

    const res = await board.delete(`/api/requests/${id}`);

    expect(res.status).toBe(409);
    expect((await res.json()).error.message).toContain("ยกเลิก");
    expect((await board.get(`/api/requests/${id}`)).status).toBe(200);
    expect((await board.delete("/api/requests/999")).status).toBe(404);
  });
});

describe("approve with a comment", () => {
  const approveRequest = { type: "approve", project: "PAY-GW", title: "อนุมัติ schema", blocking: true };

  test("the comment goes into the answer next to อนุมัติแล้ว", async () => {
    const { token } = await setup({ wakes: false });
    const id = await fileTodo(token, approveRequest);

    const res = await board.post(`/api/requests/${id}/resolve`, { comment: "ดี แต่เพิ่ม index ด้วย" });

    expect(res.status).toBe(200);
    expect((await res.json()).request.answer).toBe("อนุมัติแล้ว — ความเห็น: ดี แต่เพิ่ม index ด้วย");
  });

  test("a comment and changes together are refused; a comment is for approve only", async () => {
    const { token } = await setup({ wakes: false });
    const id = await fileTodo(token, approveRequest);
    const manual = await fileTodo(token, { type: "manual", project: "PAY-GW", title: "ตั้ง webhook" });

    expect((await board.post(`/api/requests/${id}/resolve`, { comment: "ok", changes: "แก้ชื่อ" })).status).toBe(400);
    expect((await board.post(`/api/requests/${manual}/resolve`, { comment: "ok" })).status).toBe(400);
  });

  test("approving a PR review with a comment still closes the Ticket", async () => {
    const { token } = await setup({ wakes: false });
    await callTool(board, token, "set_card_status", { ref: "PAY-GW-1", status: "in-progress" });
    await callTool(board, token, "set_card_pr", { ref: "PAY-GW-1", number: 7, url: "https://github.com/o/r/pull/7", state: "OPEN" });
    await callTool(board, token, "set_card_status", { ref: "PAY-GW-1", status: "in-review" });
    const { requests } = await (await board.get("/api/requests?status=open")).json();
    const review = requests.find((r: any) => r.ticket === "PAY-GW-1" && r.type === "approve");

    expect((await board.post(`/api/requests/${review.id}/resolve`, { comment: "เยี่ยม" })).status).toBe(200);

    const { ticket } = await (await board.get("/api/tickets/PAY-GW-1")).json();
    expect(ticket.status).toBe("done");
    expect(ticket.pr.state).toBe("MERGED");
  });
});

describe("a message to the Agent", () => {
  test("on a todo: stored for the todo's Agent, wakes it, shows in Activity, and get_messages reads it", async () => {
    const { id: agentId, token } = await setup();
    const id = await fileTodo(token);

    const res = await board.post(`/api/requests/${id}/messages`, { text: "key จะได้พรุ่งนี้ ทำส่วนอื่นไปก่อน" });

    expect(res.status).toBe(201);
    const { message } = await res.json();
    expect(message).toMatchObject({
      text: "key จะได้พรุ่งนี้ ทำส่วนอื่นไปก่อน",
      project: "PAY-GW",
      ticket: "PAY-GW-1",
      request: id,
      agent: { id: agentId, name: "OpenBot" },
    });

    const [argv] = await until(() => (calls().length ? calls() : undefined), "wake call");
    expect(argv![2]).toContain("key จะได้พรุ่งนี้ ทำส่วนอื่นไปก่อน");
    expect(argv![2]).toContain(`todo #${id}`);
    expect(argv![2]).toContain("get_messages");
    expect(argv!.slice(3)).toEqual(["--id", `message-${message.id}`]);

    expect(await activityTexts()).toContain(`ฝากถึง OpenBot เรื่อง todo #${id}: key จะได้พรุ่งนี้ ทำส่วนอื่นไปก่อน`);

    const read = await callTool(board, token, "get_messages", {});
    expect(read.isError).toBeFalsy();
    expect(read.structuredContent.messages).toEqual([message]);
  });

  test("on a Ticket: goes to the Agent working on it; get_messages with ticket reads that Ticket's messages", async () => {
    const { id: agentId, token } = await setup();
    await callTool(board, token, "set_card_status", { ref: "PAY-GW-1", status: "in-progress" }); // by = OpenBot

    const res = await board.post("/api/tickets/PAY-GW-1/messages", { text: "ใช้ sandbox ของ SCB" });

    expect(res.status).toBe(201);
    const { message } = await res.json();
    expect(message).toMatchObject({ ticket: "PAY-GW-1", request: null, agent: { id: agentId } });
    const [argv] = await until(() => (calls().length ? calls() : undefined), "wake call");
    expect(argv![2]).toContain("Ticket PAY-GW-1");
    expect(argv![2]).toContain("ใช้ sandbox ของ SCB");
    expect(await activityTexts()).toContain("ฝากถึง OpenBot เรื่อง PAY-GW-1: ใช้ sandbox ของ SCB");

    const read = await callTool(board, token, "get_messages", { ticket: "pay-gw-1" });
    expect(read.structuredContent.messages.map((m: any) => m.text)).toEqual(["ใช้ sandbox ของ SCB"]);
  });

  test("a Ticket nobody works on keeps the message for whoever picks it up; nothing is woken", async () => {
    const { token } = await setup();

    const res = await board.post("/api/tickets/PAY-GW-1/messages", { text: "เริ่มจาก webhook ก่อน" });

    expect(res.status).toBe(201);
    expect((await res.json()).message.agent).toBeNull();
    await Bun.sleep(150);
    expect(calls()).toEqual([]);
    expect(await activityTexts()).toContain("ฝากถึง Agent เรื่อง PAY-GW-1: เริ่มจาก webhook ก่อน");
    expect((await callTool(board, token, "get_messages", {})).structuredContent.messages).toEqual([]);
    const forTicket = await callTool(board, token, "get_messages", { ticket: "PAY-GW-1" });
    expect(forTicket.structuredContent.messages.map((m: any) => m.text)).toEqual(["เริ่มจาก webhook ก่อน"]);
  });

  test("on a Ticket: goes to the Agent that took the Ticket, not another Agent of the same name", async () => {
    await setup(); // an "OpenBot" connected first, never on PAY-GW-1
    const second = await (await board.post("/api/agents", { name: "OpenBot", kind: "openbot", dispatch: [join(fakeDir, "openbot-cli"), "run", "second"] })).json();
    await callTool(board, second.token, "set_card_status", { ref: "PAY-GW-1", status: "in-progress" }); // by = OpenBot

    const res = await board.post("/api/tickets/PAY-GW-1/messages", { text: "ใช้ sandbox ของ SCB" });

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.message.agent.id).toBe(second.agent.id);
    expect(body.notice).toBeNull();
    const [argv] = await until(() => (calls().length ? calls() : undefined), "wake call");
    expect(argv!.slice(0, 2)).toEqual(["run", "second"]);
    await Bun.sleep(150);
    expect(calls()).toHaveLength(1);
  });

  test("on a Ticket whose ผู้ทำ only names an Agent: nobody is woken, and the owner is told so", async () => {
    await setup();
    await board.patch("/api/tickets/PAY-GW-1", { status: "in-progress", by: "OpenBot" }); // free text, no Agent took it

    const res = await board.post("/api/tickets/PAY-GW-1/messages", { text: "เริ่มจาก webhook ก่อน" });

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.message.agent).toBeNull();
    expect(body.notice).toContain("ไม่ได้ปลุก");
    await Bun.sleep(150);
    expect(calls()).toEqual([]);
  });

  test("a revoked Agent is never woken: not through its Ticket, not through its todo", async () => {
    const { id: agentId, token } = await setup();
    const id = await fileTodo(token);
    await callTool(board, token, "set_card_status", { ref: "PAY-GW-1", status: "in-progress" });
    expect((await board.delete(`/api/agents/${agentId}`)).status).toBeLessThan(300);

    const onTicket = await board.post("/api/tickets/PAY-GW-1/messages", { text: "ยังอยู่ไหม" });
    const onTodo = await board.post(`/api/requests/${id}/messages`, { text: "ยังอยู่ไหม" });

    expect(onTicket.status).toBe(201);
    const body = await onTicket.json();
    expect(body.message.agent).toBeNull();
    expect(body.notice).toContain("ถูกถอด");
    expect(onTodo.status).toBe(409);
    await Bun.sleep(150);
    expect(calls()).toEqual([]);
  });

  test("refused: empty text, extra fields, the owner's own todo, unknown todo or Ticket", async () => {
    const { token } = await setup({ wakes: false });
    const id = await fileTodo(token);
    const own = (await (await board.post("/api/requests", { title: "โทรหาฝ่ายคลัง" })).json()).request;

    expect((await board.post(`/api/requests/${id}/messages`, { text: "  " })).status).toBe(400);
    expect((await board.post(`/api/requests/${id}/messages`, { text: "hi", value: "sk-1" })).status).toBe(400);
    expect((await board.post(`/api/requests/${own.id}/messages`, { text: "hi" })).status).toBe(409);
    expect((await board.post(`/api/requests/999/messages`, { text: "hi" })).status).toBe(404);
    expect((await board.post(`/api/tickets/PAY-GW-9/messages`, { text: "hi" })).status).toBe(404);
  });

  test("get_messages never returns another Agent's messages, not even through their Ticket", async () => {
    const { token } = await setup({ wakes: false });
    const other = await (await board.post("/api/agents", { name: "cc-2", kind: "claude-code" })).json();
    const id = await fileTodo(token);
    await board.post(`/api/requests/${id}/messages`, { text: "สำหรับ OpenBot" });

    expect((await callTool(board, other.token, "get_messages", {})).structuredContent.messages).toEqual([]);
    const viaTicket = await callTool(board, other.token, "get_messages", { ticket: "PAY-GW-1" });
    expect(viaTicket.structuredContent.messages).toEqual([]);
  });

  test("a message waiting on a Ticket is read by the Agent that takes it, and by no Agent once someone else holds it", async () => {
    const { token } = await setup({ wakes: false });
    const other = await (await board.post("/api/agents", { name: "cc-2", kind: "claude-code" })).json();
    await board.post("/api/tickets/PAY-GW-1/messages", { text: "เริ่มจาก webhook ก่อน" }); // nobody holds it yet
    const read = async (t: string) =>
      (await callTool(board, t, "get_messages", { ticket: "PAY-GW-1" })).structuredContent.messages.map((m: any) => m.text);

    await callTool(board, token, "set_card_status", { ref: "PAY-GW-1", status: "in-progress" }); // OpenBot holds it

    expect(await read(token)).toEqual(["เริ่มจาก webhook ก่อน"]);
    expect(await read(other.token)).toEqual([]);
  });
});

describe("the page", () => {
  test("the pile and the drawer carry the new buttons and call the new routes", async () => {
    board = await startTestBoard();
    const { bundle } = await pageBundle(board);

    const words = ["/cancel", "/messages", "data-pile-cancel", "data-pile-delete", "data-pile-message", "ยกเลิก todo", "ความเห็นถึง", "dw-message-notice"];
    expect(words.filter((w) => !bundle.includes(w))).toEqual([]);
  });
});
