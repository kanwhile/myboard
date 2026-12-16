import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";
import { openEventStream, type EventStream, type SseMessage } from "./sse-helpers.ts";

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function boardWithAgent(scope?: string) {
  board = await startTestBoard();
  await board.post("/api/projects", { code: "PAY-GW", name: "Payment Gateway" });
  await board.post("/api/projects/PAY-GW/tickets", { title: "webhook ธนาคาร" }); // PAY-GW-1
  return connectAgent(board, { name: "OpenBot", kind: "openbot", scope });
}

const secretRequest = {
  type: "secret",
  project: "PAY-GW",
  title: "ใส่ BANK_SANDBOX_API_KEY ใน .env",
  detail: "ได้ key จากธนาคารแล้วใส่ไว้ แล้วติ๊กเสร็จ",
  where: { file: "~/Sites/pay-gw/.env", variable: "BANK_SANDBOX_API_KEY" },
  blocking: true,
};

async function inbox(query = "") {
  const res = await board.get(`/api/requests${query}`);
  expect(res.status).toBe(200);
  return (await res.json()).requests as any[];
}

describe("request_from_me", () => {
  test("a blocking secret request lands in the inbox with the variable name and file only", async () => {
    const { token } = await boardWithAgent();

    const res = await callTool(board, token, "request_from_me", secretRequest);

    expect(res.isError).toBeFalsy();
    const id = res.structuredContent.request.id;
    const [todo] = await inbox();
    expect(todo).toMatchObject({
      id,
      type: "secret",
      status: "open",
      project: "PAY-GW",
      title: "ใส่ BANK_SANDBOX_API_KEY ใน .env",
      blocking: true,
      agent: { name: "OpenBot", kind: "openbot" },
      where: { file: "~/Sites/pay-gw/.env", variable: "BANK_SANDBOX_API_KEY", line: "BANK_SANDBOX_API_KEY=" },
      answer: null,
    });
  });

  test("a blocking request puts the Agent into รอคุณ and shows in the ระบบ's Activity", async () => {
    const { id: agentId, token } = await boardWithAgent();
    await callTool(board, token, "heartbeat", { status: "working", task: "PAY-GW-6 webhook" });

    await callTool(board, token, "request_from_me", secretRequest);

    const { agent } = await (await board.get(`/api/agents/${agentId}`)).json();
    expect(agent).toMatchObject({ status: "waiting", task: "รอคุณ: ใส่ BANK_SANDBOX_API_KEY ใน .env" });
    const { activity } = await (await board.get("/api/activity?project=PAY-GW")).json();
    expect(activity[0]).toMatchObject({ actor: "agent", text: "🙋 ฝาก todo: ใส่ BANK_SANDBOX_API_KEY ใน .env" });
  });

  test("get_request reports open, then done with the owner's answer", async () => {
    const { token } = await boardWithAgent();
    const created = await callTool(board, token, "request_from_me", secretRequest);
    const id = created.structuredContent.request.id;

    const before = await callTool(board, token, "get_request", { id });
    expect(before.structuredContent.request).toMatchObject({ id, status: "open", answer: null });

    expect((await board.post(`/api/requests/${id}/resolve`, {})).status).toBe(200);

    const after = await callTool(board, token, "get_request", { id });
    expect(after.structuredContent.request).toMatchObject({
      id,
      status: "done",
      answer: "กรอกแล้ว (ค่าไม่ผ่านบอร์ด)",
    });
  });
});

describe("request types", () => {
  async function ask(token: string, input: Record<string, unknown>) {
    const res = await callTool(board, token, "request_from_me", { project: "PAY-GW", ...input });
    if (res.isError) throw new Error(res.content[0]!.text);
    return res.structuredContent.request;
  }

  test("login needs a link to the destination and closes as ทำแล้ว", async () => {
    const { token } = await boardWithAgent();
    const bad = await callTool(board, token, "request_from_me", { type: "login", project: "PAY-GW", title: "ล็อกอิน" });
    expect(bad.isError).toBe(true);

    const req = await ask(token, { type: "login", title: "ล็อกอิน portal", where: { url: "https://portal.example/sdk" } });
    expect(req.where).toEqual({ url: "https://portal.example/sdk" });
    const { request } = await (await board.post(`/api/requests/${req.id}/resolve`, {})).json();
    expect(request).toMatchObject({ status: "done", answer: "ทำแล้ว" });
  });

  test("decision needs two or more options, marks the recommended one, and takes a choice", async () => {
    const { token } = await boardWithAgent();
    const bad = await callTool(board, token, "request_from_me", {
      type: "decision",
      project: "PAY-GW",
      title: "เลือก",
      options: ["อย่างเดียว"],
    });
    expect(bad.isError).toBe(true);

    const req = await ask(token, {
      type: "decision",
      ticket: "PAY-GW-1",
      title: "refund ซ้ำให้ทำอย่างไร?",
      options: [{ label: "ก) ตอบผลเดิม", recommended: true }, "ข) ตอบ 409"],
      blocking: true,
    });
    expect(req).toMatchObject({
      ticket: "PAY-GW-1",
      options: [
        { label: "ก) ตอบผลเดิม", recommended: true },
        { label: "ข) ตอบ 409", recommended: false },
      ],
    });

    const { request } = await (await board.post(`/api/requests/${req.id}/resolve`, { option: 0 })).json();
    expect(request).toMatchObject({ status: "done", answer: "เลือก: ก) ตอบผลเดิม" });
  });

  test("decision can be answered in the owner's own words, but not left empty", async () => {
    const { token } = await boardWithAgent();
    const req = await ask(token, { type: "decision", title: "เลือก", options: ["ก", "ข"] });

    expect((await board.post(`/api/requests/${req.id}/resolve`, {})).status).toBe(400);
    expect((await board.post(`/api/requests/${req.id}/resolve`, { option: 5 })).status).toBe(400);
    const { request } = await (
      await board.post(`/api/requests/${req.id}/resolve`, { answer: "ใช้ ก แต่เพิ่ม log" })
    ).json();
    expect(request.answer).toBe("ใช้ ก แต่เพิ่ม log");
  });

  test("approve closes as อนุมัติแล้ว, or as ขอแก้ with the owner's comment", async () => {
    const { token } = await boardWithAgent();
    const a = await ask(token, { type: "approve", title: "อนุมัติติดตั้ง node-hid" });
    const b = await ask(token, { type: "approve", title: "รีวิว PR #58", where: { url: "https://github.com/x/y/pull/58" } });

    const ra = await (await board.post(`/api/requests/${a.id}/resolve`, {})).json();
    const rb = await (await board.post(`/api/requests/${b.id}/resolve`, { changes: "เพิ่ม test เคส refund" })).json();

    expect(ra.request.answer).toBe("อนุมัติแล้ว");
    expect(rb.request.answer).toBe("ขอแก้: เพิ่ม test เคส refund");
  });

  test("manual with a checklist closes itself when the last item is ticked", async () => {
    const { token } = await boardWithAgent();
    const req = await ask(token, {
      type: "manual",
      title: "คัดลอก PDF ทดสอบ",
      where: { file: "~/Sites/doc-ai/data/pdfs/" },
      checklist: ["SOP ฝ่ายคลัง", "HR Policy"],
    });
    expect(req.checklist).toEqual([
      { text: "SOP ฝ่ายคลัง", done: false },
      { text: "HR Policy", done: false },
    ]);

    const one = await (await board.post(`/api/requests/${req.id}/checklist/0`, { done: true })).json();
    expect(one.request).toMatchObject({ status: "open", checklist: [{ done: true }, { done: false }] });

    const two = await (await board.post(`/api/requests/${req.id}/checklist/1`, { done: true })).json();
    expect(two.request).toMatchObject({ status: "done", answer: "ทำครบแล้ว" });
  });

  test("the owner can add a todo of their own, with or without a ระบบ", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "PAY-GW", name: "Payment Gateway" });

    const mine = await board.post("/api/requests", { title: "โทรหาธนาคารเรื่อง sandbox" });
    const forProject = await board.post("/api/requests", { title: "อ่านสัญญา", project: "pay-gw" });

    expect(mine.status).toBe(201);
    expect((await mine.json()).request).toMatchObject({
      type: "manual",
      agent: null,
      project: null,
      blocking: false,
      status: "open",
    });
    expect((await forProject.json()).request.project).toBe("PAY-GW");
    expect(await inbox("?project=PAY-GW")).toHaveLength(1);
  });

  test("a read-only Agent cannot file a request", async () => {
    const { token } = await boardWithAgent("read");
    const res = await callTool(board, token, "request_from_me", secretRequest);
    expect(res.isError).toBe(true);
    expect(await inbox()).toEqual([]);
  });
});

describe("the board never takes a secret", () => {
  const CANARY = "sk_live_DO_NOT_STORE_9f8e7d";

  async function nothingStored() {
    const everything = JSON.stringify([
      await (await board.get("/api/requests")).json(),
      await (await board.get("/api/activity")).json(),
    ]);
    expect(everything).not.toContain(CANARY);
  }

  test("request_from_me rejects a secret value in any field", async () => {
    const { token } = await boardWithAgent();
    const attempts = [
      { ...secretRequest, value: CANARY },
      { ...secretRequest, where: { ...secretRequest.where, value: CANARY } },
      { ...secretRequest, where: { file: "~/Sites/pay-gw/.env", line: `BANK_SANDBOX_API_KEY=${CANARY}` } },
      { ...secretRequest, where: { file: "~/Sites/pay-gw/.env", variable: `KEY=${CANARY}` } },
    ];

    for (const args of attempts) {
      const res = await callTool(board, token, "request_from_me", args);
      expect(res.isError).toBe(true);
    }
    expect(await inbox()).toEqual([]);
    await nothingStored();
  });

  test("a secret line is accepted only as NAME= with nothing after it", async () => {
    const { token } = await boardWithAgent();
    const res = await callTool(board, token, "request_from_me", {
      ...secretRequest,
      where: { file: "~/Sites/pay-gw/.env", line: "BANK_SANDBOX_API_KEY=" },
    });
    expect(res.structuredContent.request.where).toEqual({
      file: "~/Sites/pay-gw/.env",
      variable: "BANK_SANDBOX_API_KEY",
      line: "BANK_SANDBOX_API_KEY=",
    });
  });

  test("ticking a secret todo takes no value — sending one is rejected and the todo stays open", async () => {
    const { token } = await boardWithAgent();
    const { id } = (await callTool(board, token, "request_from_me", secretRequest)).structuredContent.request;

    for (const body of [{ value: CANARY }, { answer: CANARY }, { secret: CANARY }]) {
      expect((await board.post(`/api/requests/${id}/resolve`, body)).status).toBe(400);
    }
    expect((await (await board.get(`/api/requests/${id}`)).json()).request.status).toBe("open");
    await nothingStored();
  });

  test("checklist ticks and the owner's own todo take no extra fields either", async () => {
    const { token } = await boardWithAgent();
    const { id } = (
      await callTool(board, token, "request_from_me", {
        type: "manual",
        project: "PAY-GW",
        title: "ตั้งค่า",
        checklist: ["ขั้นแรก", "ขั้นสอง"],
      })
    ).structuredContent.request;

    expect((await board.post(`/api/requests/${id}/checklist/0`, { done: true, value: CANARY })).status).toBe(400);
    expect((await board.post("/api/requests", { title: "x", password: CANARY })).status).toBe(400);
    await nothingStored();
  });

  test("no MCP tool offers a field for a key, password or OTP, and inbox tools refuse extra fields", async () => {
    const { token } = await boardWithAgent();
    const body = await (
      await fetch(board.url + "/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      })
    ).json();

    const fieldNames: string[] = [];
    const walk = (schema: any) => {
      if (!schema || typeof schema !== "object") return;
      for (const [name, sub] of Object.entries(schema.properties ?? {})) {
        fieldNames.push(name);
        walk(sub);
      }
      walk(schema.items);
      for (const s of schema.anyOf ?? []) walk(s);
    };
    for (const tool of body.result.tools) walk(tool.inputSchema);
    expect(fieldNames.filter((n) => /value|secret|password|passwd|otp|token|key$/i.test(n))).toEqual([]);

    const inboxTools = body.result.tools.filter((t: any) => ["request_from_me", "get_request"].includes(t.name));
    expect(inboxTools).toHaveLength(2);
    for (const t of inboxTools) expect(t.inputSchema.additionalProperties).toBe(false);
  });
});

describe("closing a todo", () => {
  test("ticking a todo closes it with an answer and records it in Activity", async () => {
    const { token } = await boardWithAgent();
    const created = await callTool(board, token, "request_from_me", secretRequest);
    const id = created.structuredContent.request.id;

    const res = await board.post(`/api/requests/${id}/resolve`, {});

    expect(res.status).toBe(200);
    expect(await inbox("?status=open")).toEqual([]);
    const [done] = await inbox("?status=done");
    expect(done).toMatchObject({ id, status: "done", answer: "กรอกแล้ว (ค่าไม่ผ่านบอร์ด)" });
    expect(done.resolvedAt).toBeString();
    const { activity } = await (await board.get("/api/activity?project=PAY-GW")).json();
    expect(activity[0]).toMatchObject({
      actor: "me",
      text: "✓ ใส่ BANK_SANDBOX_API_KEY ใน .env → กรอกแล้ว (ค่าไม่ผ่านบอร์ด)",
    });
  });

  test("closing the Agent's last blocking todo puts it back to working", async () => {
    const { id: agentId, token } = await boardWithAgent();
    await callTool(board, token, "heartbeat", { status: "working" });
    const first = (await callTool(board, token, "request_from_me", secretRequest)).structuredContent.request;
    const second = (
      await callTool(board, token, "request_from_me", {
        type: "login",
        project: "PAY-GW",
        title: "ล็อกอิน portal ธนาคาร (มี OTP)",
        where: { url: "https://sandbox.bank.example/login" },
        blocking: true,
      })
    ).structuredContent.request;
    const agentStatus = async () => (await (await board.get(`/api/agents/${agentId}`)).json()).agent;

    await board.post(`/api/requests/${first.id}/resolve`, {});
    expect((await agentStatus()).status).toBe("waiting");

    await board.post(`/api/requests/${second.id}/resolve`, {});
    expect(await agentStatus()).toMatchObject({
      status: "working",
      task: "ทำต่อหลัง: ล็อกอิน portal ธนาคาร (มี OTP)",
    });
  });

  test("a todo that is already closed cannot be closed again", async () => {
    const { token } = await boardWithAgent();
    const { id } = (await callTool(board, token, "request_from_me", secretRequest)).structuredContent.request;

    await board.post(`/api/requests/${id}/resolve`, {});
    expect((await board.post(`/api/requests/${id}/resolve`, {})).status).toBe(409);
  });
});

describe("live updates for todos", () => {
  const change = (type: string) => (m: SseMessage) => m.event === "change" && m.data?.type === type;
  let stream: EventStream | undefined;

  afterEach(() => {
    stream?.close();
    stream = undefined;
  });

  test("a new todo reaches open pages with a toast", async () => {
    const { token } = await boardWithAgent();
    stream = await openEventStream(board);

    await callTool(board, token, "request_from_me", secretRequest);

    const msg = await stream.next(change("todo.created"));
    expect(msg.data).toMatchObject({
      project: "PAY-GW",
      toast: "🙋 OpenBot ฝาก todo: ใส่ BANK_SANDBOX_API_KEY ใน .env",
      data: { title: "ใส่ BANK_SANDBOX_API_KEY ใน .env", status: "open" },
    });
    expect((await stream.next(change("agent.changed"))).data.data).toMatchObject({
      task: "รอคุณ: ใส่ BANK_SANDBOX_API_KEY ใน .env",
    });
  });

  test("closing a todo pushes it and the Agent going back to work", async () => {
    const { token } = await boardWithAgent();
    await callTool(board, token, "heartbeat", { status: "working" });
    const { id } = (await callTool(board, token, "request_from_me", secretRequest)).structuredContent.request;
    stream = await openEventStream(board);

    await board.post(`/api/requests/${id}/resolve`, {});

    expect((await stream.next(change("todo.resolved"))).data.data).toMatchObject({ id, status: "done" });
    expect((await stream.next(change("agent.changed"))).data.data).toMatchObject({ status: "working" });
  });

  test("ticking one checklist item pushes the updated todo", async () => {
    const { token } = await boardWithAgent();
    const { id } = (
      await callTool(board, token, "request_from_me", {
        type: "manual",
        project: "PAY-GW",
        title: "ตั้งค่า",
        checklist: ["ขั้นแรก", "ขั้นสอง"],
      })
    ).structuredContent.request;
    stream = await openEventStream(board);

    await board.post(`/api/requests/${id}/checklist/0`, { done: true });

    expect((await stream.next(change("todo.updated"))).data.data).toMatchObject({ id, status: "open" });
  });
});
