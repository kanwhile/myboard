import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function attention() {
  const res = await board.get("/api/attention");
  expect(res.status).toBe(200);
  return (await res.json()).projects as { code: string; reasons: string[] }[];
}

describe("Attention and รอคุณ counts", () => {
  test("a ระบบ with a blocking todo needs attention until the todo is closed", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "PAY-GW", name: "Payment Gateway" });
    await board.post("/api/projects", { code: "HR-TIME", name: "HR" });
    const { token } = await connectAgent(board);

    const ask = (project: string, blocking: boolean) =>
      callTool(board, token, "request_from_me", {
        type: "approve",
        project,
        title: `อนุมัติ ${project}`,
        blocking,
      }).then((r) => r.structuredContent.request);

    const blocking = await ask("PAY-GW", true);
    await ask("HR-TIME", false);

    expect(await attention()).toEqual([
      expect.objectContaining({ code: "PAY-GW", reasons: ["Agent รอคุณ 1 เรื่อง"] }),
    ]);

    await board.post(`/api/requests/${blocking.id}/resolve`, {});
    expect(await attention()).toEqual([]);
  });

  test("Blocked, At Risk and นิ่ง ระบบ show with their reasons", async () => {
    const day = 24 * 60 * 60 * 1000;
    let clock = Date.parse("2026-12-01T09:00:00Z");
    board = await startTestBoard({ now: () => new Date(clock) });
    await board.post("/api/projects", { code: "OLD", name: "Old", phase: "In Development" });
    await board.post("/api/projects", { code: "RISK", name: "Risk", health: "At Risk" });
    clock += 8 * day;
    await board.post("/api/projects", { code: "STUCK", name: "Stuck", health: "Blocked" });
    await board.post("/api/projects", { code: "FINE", name: "Fine" });
    await board.patch("/api/projects/RISK", {});

    expect(await attention()).toEqual([
      expect.objectContaining({ code: "OLD", reasons: ["นิ่ง 8 วัน"] }),
      expect.objectContaining({ code: "RISK", reasons: ["At Risk"] }),
      expect.objectContaining({ code: "STUCK", reasons: ["Blocked"] }),
    ]);
  });

  test("the summary counts open todos per ระบบ and how many have an Agent waiting", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "PAY-GW", name: "Payment Gateway" });
    const { token } = await connectAgent(board);
    for (const blocking of [true, false]) {
      await callTool(board, token, "request_from_me", { type: "approve", project: "PAY-GW", title: "x", blocking });
    }
    await board.post("/api/requests", { title: "ของฉันเอง" });

    const res = await board.get("/api/requests/summary");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      open: 3,
      blocking: 1,
      byProject: { "PAY-GW": { open: 2, blocking: 1 } },
    });
  });
});
