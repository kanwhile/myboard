import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent, mcpRequest } from "./agent-helpers.ts";

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

describe("MCP authentication", () => {
  test("an Agent with its token can initialize an MCP session", async () => {
    board = await startTestBoard();
    const { token } = await connectAgent(board);

    const res = await mcpRequest(board, token, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "devboard" } },
    });
  });

  test("calling MCP without a token or with an unknown token is rejected", async () => {
    board = await startTestBoard();
    await connectAgent(board);

    expect((await mcpRequest(board, null, "tools/list")).status).toBe(401);
    expect((await mcpRequest(board, "dvb_not-a-real-token", "tools/list")).status).toBe(401);
  });
});
