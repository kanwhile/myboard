import type { TestBoard } from "./helpers.ts";

/** Speak MCP (Streamable HTTP, JSON-RPC over POST /mcp) to a test board. */
export async function mcpRequest(
  board: TestBoard,
  token: string | null,
  method: string,
  params: unknown = {},
  extraHeaders: Record<string, string> = {},
): Promise<Response> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    ...extraHeaders,
  };
  if (token !== null) headers.authorization = `Bearer ${token}`;
  return fetch(board.url + "/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

/** Call an MCP tool and return the JSON-RPC result (throws on HTTP/protocol errors). */
export async function callTool(
  board: TestBoard,
  token: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ isError?: boolean; structuredContent?: any; content: { type: string; text: string }[] }> {
  const res = await mcpRequest(board, token, "tools/call", { name, arguments: args });
  if (res.status !== 200) throw new Error(`tools/call ${name}: HTTP ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(`tools/call ${name}: ${body.error.message}`);
  return body.result;
}

/** Connect a new Agent through the owner's REST API; returns its id and one-time token. */
export async function connectAgent(
  board: TestBoard,
  input: { name?: string; kind?: string; role?: string; scope?: string; project?: string } = {},
): Promise<{ id: string; token: string; agent: any }> {
  const res = await board.post("/api/agents", { name: "Claude Code", kind: "claude-code", ...input });
  if (res.status !== 201) throw new Error(`connect agent: HTTP ${res.status} ${await res.text()}`);
  const { agent, token } = await res.json();
  return { id: agent.id, token, agent };
}
