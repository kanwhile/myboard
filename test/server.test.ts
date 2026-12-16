import { afterEach, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

test("the server listens on loopback only", async () => {
  board = await startTestBoard();

  expect(new URL(board.url).hostname).toBe("127.0.0.1");
});

test("the Command Center page is served at /", async () => {
  board = await startTestBoard();

  const res = await board.get("/");

  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toContain("text/html");
  expect(await res.text()).toContain("Command Center");
});

test("unknown API paths answer with a JSON 404", async () => {
  board = await startTestBoard();

  const res = await board.get("/api/nothing-here");

  expect(res.status).toBe(404);
  expect((await res.json()).error.kind).toBe("not-found");
});
