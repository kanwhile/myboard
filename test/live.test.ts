import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";
import { openEventStream, type EventStream, type SseMessage } from "./sse-helpers.ts";

let board: TestBoard;
let stream: EventStream | undefined;

afterEach(async () => {
  stream?.close();
  stream = undefined;
  await board?.stop();
});

const change = (type: string) => (m: SseMessage) => m.event === "change" && m.data?.type === type;

describe("live updates over SSE", () => {
  test("an Agent's log_progress reaches an open page as an activity change", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "INV-POS", name: "POS" });
    const { token } = await connectAgent(board);
    stream = await openEventStream(board);

    await callTool(board, token, "log_progress", { project: "INV-POS", text: "เสร็จ 3/5 เคส" });

    const msg = await stream.next(change("activity.added"));
    expect(msg.data).toMatchObject({ type: "activity.added", project: "INV-POS" });
    expect(msg.data.data).toMatchObject({ text: "เสร็จ 3/5 เคส", actor: "agent" });
  });

  test("an Agent's heartbeat reaches an open page with the Agent's new status", async () => {
    board = await startTestBoard();
    const { id, token } = await connectAgent(board);
    stream = await openEventStream(board);

    await callTool(board, token, "heartbeat", { status: "working", task: "INV-POS-4 เชื่อมเครื่องสแกน" });

    const msg = await stream.next(change("agent.changed"));
    expect(msg.data.data).toMatchObject({ id, status: "working", task: "INV-POS-4 เชื่อมเครื่องสแกน" });
  });

  test("connecting, rotating and revoking an Agent are pushed to open pages", async () => {
    board = await startTestBoard();
    stream = await openEventStream(board);

    const { id } = await connectAgent(board, { name: "OpenCode", kind: "opencode" });
    expect((await stream.next(change("agent.changed"))).data.data).toMatchObject({ id, name: "OpenCode" });

    await board.post(`/api/agents/${id}/rotate`, {});
    expect((await stream.next(change("agent.changed"))).data.data).toMatchObject({ id });

    await fetch(`${board.url}/api/agents/${id}`, { method: "DELETE" });
    expect((await stream.next(change("agent.removed"))).data.data).toEqual({ id });
  });

  test("a set_health call pushes the ระบบ's new health and its Activity entry", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "PAY-GW", name: "Payment" });
    const { token } = await connectAgent(board);
    stream = await openEventStream(board);

    await callTool(board, token, "set_health", { project: "PAY-GW", health: "Blocked", reason: "รอ key" });

    const updated = await stream.next(change("project.updated"));
    expect(updated.data).toMatchObject({ project: "PAY-GW", data: { code: "PAY-GW", health: "Blocked" } });
    expect((await stream.next(change("activity.added"))).data.project).toBe("PAY-GW");
  });

  test("changes the owner makes over REST are pushed too", async () => {
    board = await startTestBoard();
    stream = await openEventStream(board);

    await board.post("/api/projects", { code: "FIX-APP", name: "แจ้งซ่อม" });
    expect((await stream.next(change("project.created"))).data).toMatchObject({ project: "FIX-APP" });

    await board.patch("/api/projects/FIX-APP", { nextFocus: "ออกแบบ schema" });
    expect((await stream.next(change("project.updated"))).data.data).toMatchObject({ nextFocus: "ออกแบบ schema" });
  });

  test("adding and moving a Ticket pushes the Ticket and its ระบบ's new progress", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "PAY-GW", name: "Payment" });
    stream = await openEventStream(board);

    await board.post("/api/projects/PAY-GW/tickets", { title: "เชื่อม gateway", status: "queued" });
    const created = await stream.next(change("ticket.created"));
    expect(created.data).toMatchObject({ project: "PAY-GW", data: { ref: "PAY-GW-1", status: "queued" } });

    await board.patch("/api/tickets/PAY-GW-1", { status: "done" });
    expect((await stream.next(change("ticket.updated"))).data.data).toMatchObject({ ref: "PAY-GW-1", status: "done" });
    const project = await stream.next(change("project.updated"));
    expect(project.data.project).toBe("PAY-GW");
  });

  test("every change carries an increasing id", async () => {
    board = await startTestBoard();
    stream = await openEventStream(board);

    await board.post("/api/projects", { code: "A", name: "A" });
    await board.post("/api/projects", { code: "B", name: "B" });

    const first = await stream.next(change("project.created"));
    const second = await stream.next(change("project.created"));
    expect(Number(second.id)).toBeGreaterThan(Number(first.id));
  });

  test("a failed tool call pushes nothing", async () => {
    board = await startTestBoard();
    const { token } = await connectAgent(board, { scope: "read" });
    stream = await openEventStream(board);

    const result = await callTool(board, token, "log_progress", { project: "NOPE", text: "x" });
    expect(result.isError).toBe(true);

    await board.post("/api/projects", { code: "AFTER", name: "marker" });
    const next = await stream.next((m) => m.event === "change");
    expect(next.data).toMatchObject({ type: "project.created", project: "AFTER" });
  });
});

describe("reconnecting", () => {
  test("each connection opens with a ready frame that tells the browser how soon to retry", async () => {
    board = await startTestBoard();
    stream = await openEventStream(board);

    const ready = await stream.next();
    expect(ready.event).toBe("ready");
    expect(ready.retry).toBeGreaterThan(0);
    expect(ready.retry).toBeLessThanOrEqual(5000);
    expect(typeof ready.data.boot).toBe("string");
  });

  test("a server restart ends open streams, and a new connection gets changes from the new server", async () => {
    board = await startTestBoard();
    const before = await openEventStream(board);
    const bootBefore = (await before.next()).data.boot;

    await board.restart();
    await before.closed; // the page's EventSource sees the end and reconnects

    stream = await openEventStream(board);
    const ready = await stream.next();
    expect(ready.data.boot).not.toBe(bootBefore);

    await board.post("/api/projects", { code: "BACK", name: "หลัง restart" });
    expect((await stream.next(change("project.created"))).data.project).toBe("BACK");
  });
});
