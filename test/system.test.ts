import { afterEach, expect, test } from "bun:test";
import pkg from "../package.json";
import { callTool, connectAgent } from "./agent-helpers.ts";
import { startTestBoard, type TestBoard } from "./helpers.ts";

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

test("health reports the board version, schema version and connected Agents", async () => {
  board = await startTestBoard();

  const res = await board.get("/api/health");

  expect(res.status).toBe(200);
  const health = await res.json();
  expect(health.ok).toBe(true);
  expect(health.version).toBe(pkg.version);
  expect(health.schemaVersion).toBeGreaterThanOrEqual(1);
  expect(health.agentsConnected).toBe(0);
  expect(health.pid).toBe(process.pid);
});

test("health counts Agents that have a live heartbeat and are not revoked", async () => {
  board = await startTestBoard();
  const live = await connectAgent(board, { name: "Claude Code" });
  await connectAgent(board, { name: "never sent a heartbeat" });
  const revoked = await connectAgent(board, { name: "revoked" });
  await callTool(board, live.token, "heartbeat", {});
  await callTool(board, revoked.token, "heartbeat", {});
  await fetch(`${board.url}/api/agents/${revoked.id}`, { method: "DELETE" });

  const health = await (await board.get("/api/health")).json();

  expect(health.agentsConnected).toBe(1);
});

test("the schema version survives a restart on the same database", async () => {
  board = await startTestBoard();
  const before = (await (await board.get("/api/health")).json()).schemaVersion;

  await board.restart();

  expect((await (await board.get("/api/health")).json()).schemaVersion).toBe(before);
});

test("the Command Center page loads no assets from other hosts (works offline)", async () => {
  board = await startTestBoard();

  const html = await (await board.get("/")).text();
  const refs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]!);

  expect(refs.length).toBeGreaterThan(0);
  expect(refs.filter((r) => /^(https?:)?\/\//.test(r))).toEqual([]);
  for (const ref of refs.filter((r) => r.endsWith(".css"))) {
    const css = await (await board.get(new URL(ref, board.url).pathname)).text();
    expect(css).not.toMatch(/url\((["']?)(https?:)?\/\//);
  }
});
