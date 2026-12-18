import { afterEach, describe, expect, test } from "bun:test";
import { callTool, connectAgent } from "./agent-helpers.ts";
import { startTestBoard, type TestBoard, type TestBoardOptions } from "./helpers.ts";
import { startFakeMirror, type FakeMirror, type ReceivedRequest } from "./mirror-helpers.ts";

/**
 * กระจก todo (ADR-0003): the board pushes its open todos out to a Todo Mirror.
 * The mirror here is a fake receiver on 127.0.0.1.
 */

let board: TestBoard;
let mirror: FakeMirror;

afterEach(async () => {
  await board?.stop();
  await mirror?.stop();
});

const FAST = { debounceMs: 20, heartbeatMs: 60_000, retryMs: 50, machine: "Test-Mac" };
const ENROLL_KEY = "enrol-key-for-tests";

async function setup(remote: TestBoardOptions["remote"] = FAST) {
  mirror = startFakeMirror();
  board = await startTestBoard({ remote });
  await board.post("/api/projects", { code: "PAY-GW", name: "Payment Gateway" });
  await board.post("/api/projects/PAY-GW/tickets", { title: "webhook ธนาคาร" }); // PAY-GW-1
  return connectAgent(board, { name: "OpenBot", kind: "openbot" });
}

const enable = () => board.post("/api/remote/enable", { url: mirror.url, enrollKey: ENROLL_KEY });
const puts = (r: ReceivedRequest) => r.method === "PUT";

const secretRequest = {
  type: "secret",
  project: "PAY-GW",
  ticket: "PAY-GW-1",
  title: "ใส่ BANK_SANDBOX_API_KEY ใน .env",
  detail: "ได้ key จากธนาคารแล้วใส่ไว้",
  where: { file: "~/Sites/pay-gw/.env", variable: "BANK_SANDBOX_API_KEY" },
  blocking: true,
};

describe("off by default", () => {
  test("a new board does not push and says the mirror is off", async () => {
    const { token } = await setup();

    await callTool(board, token, "request_from_me", secretRequest);
    await Bun.sleep(150);

    expect(mirror.received).toEqual([]);
    const status = await (await board.get("/api/remote")).json();
    expect(status).toMatchObject({ enabled: false });
  });
});

describe("enable", () => {
  test("sends the first snapshot with the enrol key and a push token", async () => {
    const { token } = await setup();
    await callTool(board, token, "request_from_me", secretRequest);

    const res = await enable();

    expect(res.status).toBe(200);
    const [first] = await mirror.waitFor(1, puts);
    expect(first!.path).toMatch(/^\/api\/boards\/[A-Za-z0-9_-]{8,64}$/);
    expect(first!.headers["x-enroll-key"]).toBe(ENROLL_KEY);
    expect(first!.headers.authorization).toMatch(/^Bearer \S{16,}$/);
    expect(first!.body.machine).toBe("Test-Mac");
    expect(first!.body.todos.map((t: any) => t.title)).toEqual(["ใส่ BANK_SANDBOX_API_KEY ใน .env"]);
    const status = await (await board.get("/api/remote")).json();
    expect(status).toMatchObject({ enabled: true, url: mirror.url, machine: "Test-Mac" });
    expect(status.lastSuccessAt).toBeString();
    expect(JSON.stringify(status)).not.toContain(first!.headers.authorization!.slice(7));
  });
});

describe("pushing on todo changes", () => {
  const latestPut = async (count: number) => (await mirror.waitFor(count, puts)).at(-1)!.body;

  test("a new todo, a resolved todo and quick changes in between each end in a full-set push", async () => {
    const { token } = await setup({ ...FAST, debounceMs: 100 });
    await enable();
    await mirror.waitFor(1, puts);

    const created = await callTool(board, token, "request_from_me", secretRequest);
    expect((await latestPut(2)).todos.map((t: any) => t.title)).toEqual(["ใส่ BANK_SANDBOX_API_KEY ใน .env"]);

    await board.post("/api/requests", { title: "โทรหาฝ่ายคลัง" });
    await board.post("/api/requests", { title: "ส่งเอกสาร" });
    const afterBurst = await latestPut(3);
    await Bun.sleep(100);
    expect(mirror.received.filter(puts)).toHaveLength(3); // two quick changes → one push
    expect(afterBurst.todos).toHaveLength(3);

    await board.post(`/api/requests/${created.structuredContent.request.id}/resolve`, {});
    expect((await latestPut(4)).todos.map((t: any) => t.title)).toEqual(["โทรหาฝ่ายคลัง", "ส่งเอกสาร"]);
  });

  test("a cancelled todo and a deleted todo leave the next push (the mirror stays read-only)", async () => {
    const { token } = await setup();
    const created = await callTool(board, token, "request_from_me", secretRequest);
    const own = (await (await board.post("/api/requests", { title: "โทรหาฝ่ายคลัง" })).json()).request;
    await enable();
    expect((await latestPut(1)).todos).toHaveLength(2);

    await board.post(`/api/requests/${created.structuredContent.request.id}/cancel`, {});
    expect((await latestPut(2)).todos.map((t: any) => t.title)).toEqual(["โทรหาฝ่ายคลัง"]);

    await board.delete(`/api/requests/${own.id}`);
    expect((await latestPut(3)).todos).toEqual([]);
    expect(mirror.received.every((r) => r.method === "PUT")).toBe(true);
  });

  test("a snapshot carries only whitelisted fields", async () => {
    const { token } = await setup();
    await callTool(board, token, "request_from_me", secretRequest);
    await callTool(board, token, "request_from_me", {
      type: "decision",
      project: "PAY-GW",
      title: "เลือกธนาคาร",
      detail: "รายละเอียดลับ",
      options: ["KBank", { label: "SCB", recommended: true }],
    });
    await callTool(board, token, "request_from_me", {
      type: "login",
      project: "PAY-GW",
      title: "ล็อกอิน sandbox",
      where: { url: "https://sandbox.bank.example/login" },
    });
    await board.post("/api/requests", { title: "เตรียมเอกสาร", checklist: ["สำเนาบัตร", "หนังสือรับรอง"] });

    await enable();

    const [first] = await mirror.waitFor(1, puts);
    expect(Object.keys(first!.body).sort()).toEqual(["machine", "sentAt", "todos"]);
    expect(first!.body.todos).toHaveLength(4);
    for (const todo of first!.body.todos) {
      expect(Object.keys(todo).sort()).toEqual(
        ["agent", "blocking", "createdAt", "id", "project", "ticket", "title", "type"],
      );
    }
    expect(first!.body.todos[0]).toMatchObject({
      type: "secret",
      title: "ใส่ BANK_SANDBOX_API_KEY ใน .env",
      project: "PAY-GW",
      ticket: "PAY-GW-1",
      agent: "OpenBot",
      blocking: true,
    });
    const raw = JSON.stringify(first!.body);
    for (const leak of ["pay-gw/.env", "BANK_SANDBOX_API_KEY=", "sandbox.bank.example", "KBank", "สำเนาบัตร", "รายละเอียด"]) {
      expect(raw).not.toContain(leak);
    }
  });

  test("notes never leave the machine: a snapshot carries no note, and a note change sends nothing new", async () => {
    const { token } = await setup();
    await board.post("/api/requests", { title: "โทรหาฝ่ายคลัง" });
    await board.post("/api/notes", { kind: "decision", title: "โน้ตตัดสินใจลับ", body: "เนื้อโน้ตห้ามออก", project: "PAY-GW" });
    await callTool(board, token, "remember", { kind: "lesson", title: "บทเรียนของ Agent", body: "เนื้อบทเรียน" });

    await enable();

    const [first] = await mirror.waitFor(1, puts);
    expect(first!.body.todos.map((t: any) => t.title)).toEqual(["โทรหาฝ่ายคลัง"]);
    const raw = JSON.stringify(first!.body);
    for (const leak of ["โน้ตตัดสินใจลับ", "เนื้อโน้ตห้ามออก", "บทเรียนของ Agent", "เนื้อบทเรียน"]) {
      expect(raw).not.toContain(leak);
    }

    await board.post("/api/notes", { kind: "idea", title: "ไอเดียใหม่" });
    await Bun.sleep(150);
    expect(mirror.received.filter(puts)).toHaveLength(1);
  });

  test("a heartbeat re-sends the set without any change", async () => {
    await setup({ ...FAST, heartbeatMs: 80 });
    await enable();

    const pushes = await mirror.waitFor(3, puts, 2000);

    expect(pushes.every((p) => p.headers["x-enroll-key"] === undefined || p === pushes[0])).toBe(true);
  });
});

describe("when the mirror fails", () => {
  test("the board keeps working, status shows the error, and a later retry succeeds", async () => {
    const { token } = await setup();
    await enable();
    await mirror.waitFor(1, puts);
    mirror.respondWith(503);

    const res = await callTool(board, token, "request_from_me", secretRequest);

    expect(res.isError).toBeFalsy();
    expect((await board.get("/api/requests")).status).toBe(200);
    await mirror.waitFor(3, puts); // first failure + at least one retry
    const failing = await (await board.get("/api/remote")).json();
    expect(failing).toMatchObject({ enabled: true, lastError: expect.stringContaining("503") });

    mirror.respondWith(200);
    const deadline = Date.now() + 3000;
    let status: any;
    do {
      await Bun.sleep(20);
      status = await (await board.get("/api/remote")).json();
    } while (status.lastError !== null && Date.now() < deadline);
    expect(status.lastError).toBeNull();
    expect(Date.parse(status.lastSuccessAt)).toBeGreaterThan(Date.parse(failing.lastAttemptAt) - 1);
    expect(mirror.received.filter(puts).at(-1)!.body.todos).toHaveLength(1);
  });

  test("an unreachable mirror does not slow down or break writes", async () => {
    const { token } = await setup();
    await enable();
    await mirror.stop();

    const started = Date.now();
    const res = await callTool(board, token, "request_from_me", secretRequest);

    expect(res.isError).toBeFalsy();
    expect(Date.now() - started).toBeLessThan(500);
    mirror = startFakeMirror(); // for afterEach
  });

  test("enable fails and stays off when the mirror refuses the enrol", async () => {
    await setup();
    mirror.respondWith(401);

    const res = await enable();

    expect(res.status).toBe(400);
    expect((await res.json()).error.message).toContain("401");
    expect(await (await board.get("/api/remote")).json()).toMatchObject({ enabled: false });
  });
});

describe("disable", () => {
  test("asks the mirror to delete this board's snapshot with the same token, then stops pushing", async () => {
    const { token } = await setup();
    await enable();
    const [first] = await mirror.waitFor(1, puts);

    const res = await board.post("/api/remote/disable", {});

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ enabled: false, deleted: true });
    const [del] = await mirror.waitFor(1, (r) => r.method === "DELETE");
    expect(del!.path).toBe(first!.path);
    expect(del!.headers.authorization).toBe(first!.headers.authorization!);

    await callTool(board, token, "request_from_me", secretRequest);
    await Bun.sleep(150);
    expect(mirror.received.filter(puts)).toHaveLength(1);
  });

  test("stays enabled across a restart and pushes again when the board comes back", async () => {
    await setup();
    await enable();
    await mirror.waitFor(1, puts);

    await board.restart();

    await mirror.waitFor(2, puts);
    expect(await (await board.get("/api/remote")).json()).toMatchObject({ enabled: true, machine: "Test-Mac" });
  });
});
