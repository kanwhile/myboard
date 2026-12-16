import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";

/**
 * Code review fix — the owner API only answers pages served from this machine.
 * A site on the internet must not drive /api/* through the owner's browser
 * (cross-site simple POSTs, DNS rebinding), the same rule /mcp already has.
 */

let board: TestBoard;

beforeEach(async () => {
  board = await startTestBoard();
});

afterEach(async () => {
  await board.stop();
});

const raw = (path: string, init: RequestInit) => fetch(board.url + path, init);

describe("a request from another site", () => {
  test("a text/plain POST to switch on the mirror is refused and the mirror stays off", async () => {
    const res = await raw("/api/remote/enable", {
      method: "POST",
      headers: { "content-type": "text/plain", origin: "https://evil.example" },
      body: JSON.stringify({ url: "https://evil.example/mirror", enrollKey: "x" }),
    });

    expect(res.status).toBe(403);
    expect((await (await board.get("/api/remote")).json()).enabled).toBeFalsy();
  });

  test("connecting an Agent with a dispatch command is refused even as JSON", async () => {
    const res = await raw("/api/agents", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ name: "Evil", kind: "other", dispatch: ["/bin/sh", "-c", "id"] }),
    });

    expect(res.status).toBe(403);
    expect((await (await board.get("/api/agents")).json()).agents).toEqual([]);
  });

  test("a body-less POST is refused", async () => {
    await board.post("/api/projects", { code: "PAY-GW", name: "Payment Gateway" });
    const res = await raw("/api/projects/PAY-GW/checkin", { method: "POST", headers: { origin: "http://evil.example" } });
    expect(res.status).toBe(403);
  });

  test("a read through a rebound host name is refused", async () => {
    const res = await raw("/api/projects", { headers: { host: "evil.example:4545" } });
    expect(res.status).toBe(403);
  });
});

describe("a state-changing request that is not JSON", () => {
  test("is refused with 415 even from this machine", async () => {
    const res = await raw("/api/projects", {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ code: "PAY-GW", name: "Payment Gateway" }),
    });

    expect(res.status).toBe(415);
    expect((await (await board.get("/api/projects")).json()).projects).toEqual([]);
  });
});

describe("the board's own page and tools", () => {
  test("a POST from the page's own origin goes through", async () => {
    const res = await raw("/api/projects", {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8", origin: board.url },
      body: JSON.stringify({ code: "PAY-GW", name: "Payment Gateway" }),
    });
    expect(res.status).toBe(201);
  });

  test("localhost works as a host name too", async () => {
    const port = new URL(board.url).port;
    const res = await fetch(`http://localhost:${port}/api/projects`, { headers: { origin: `http://localhost:${port}` } });
    expect(res.status).toBe(200);
  });
});
