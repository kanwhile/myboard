import { afterEach, expect, test } from "bun:test";
import pkg from "../package.json";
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
