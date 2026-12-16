import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function boardWithAgent(scope?: string) {
  board = await startTestBoard();
  await board.post("/api/projects", { code: "PAY-GW", name: "Payment Gateway" });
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
