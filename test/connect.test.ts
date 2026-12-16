import { afterEach, beforeEach, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { connectAgent } from "./agent-helpers.ts";

/** What `devboard connect` needs from the board's REST API (ticket 13). */

let board: TestBoard;

beforeEach(async () => {
  board = await startTestBoard();
});

afterEach(async () => {
  await board.stop();
});

test("connecting records the machine and a dispatch channel for waking the Agent", async () => {
  const res = await board.post("/api/agents", {
    kind: "openbot",
    name: "openbot@mac-mini",
    host: "mac-mini",
    dispatch: ["/opt/bin/openbot-cli", "run", "planner"],
  });

  expect(res.status).toBe(201);
  const { agent } = await res.json();
  expect(agent.host).toBe("mac-mini");
  expect(agent.dispatch).toEqual(["/opt/bin/openbot-cli", "run", "planner"]);

  const listed = (await (await board.get("/api/agents")).json()).agents;
  expect(listed[0].dispatch).toEqual(["/opt/bin/openbot-cli", "run", "planner"]);
});

test("an Agent without a dispatch channel has none", async () => {
  const { agent } = await connectAgent(board);
  expect(agent.dispatch).toBeNull();
});

test("a dispatch channel must be a non-empty list of strings", async () => {
  for (const dispatch of ["openbot-cli run x", [], [1, 2]]) {
    const res = await board.post("/api/agents", { kind: "openbot", dispatch });
    expect(res.status).toBe(400);
  }
});

test("a token can be resolved to its Agent so an old config can be revoked", async () => {
  const { id, token } = await connectAgent(board);

  const res = await fetch(board.url + "/api/agents/me", { headers: { authorization: `Bearer ${token}` } });
  expect(res.status).toBe(200);
  expect((await res.json()).agent.id).toBe(id);

  const bad = await fetch(board.url + "/api/agents/me", { headers: { authorization: "Bearer nope" } });
  expect(bad.status).toBe(401);
});
