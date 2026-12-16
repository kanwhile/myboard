import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, test, vi } from "vitest";

const ENROLL_KEY = "test-enroll-key";
const BASE = "https://mirror.example";

type Todo = {
  id: number;
  type: string;
  title: string;
  project: string | null;
  ticket: string | null;
  agent: string | null;
  blocking: boolean;
  createdAt: string;
};

function todo(overrides: Partial<Todo> = {}): Todo {
  return {
    id: 1,
    type: "secret",
    title: "ใส่ BANK_SANDBOX_API_KEY",
    project: "PAY-GW",
    ticket: "PAY-GW-6",
    agent: "Claude Code",
    blocking: true,
    createdAt: "2026-12-16T08:00:00.000Z",
    ...overrides,
  };
}

const call = (path: string, init?: RequestInit) => exports.default.fetch(new Request(BASE + path, init));

/** What a board sends: PUT the whole set; the enrol key only matters the first time. */
function push(board: string, token: string, body: unknown, opts: { enrollKey?: string } = {}) {
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  if (opts.enrollKey) headers["x-enroll-key"] = opts.enrollKey;
  return call(`/api/boards/${board}`, { method: "PUT", headers, body: JSON.stringify(body) });
}

function snapshot(machine: string, todos: Todo[], sentAt = new Date().toISOString()) {
  return { machine, sentAt, todos };
}

async function boards() {
  const res = await call("/api/todos");
  expect(res.status).toBe(200);
  return (await res.json()) as {
    boards: { id: string; machine: string; receivedAt: string; offline: boolean; todos: (Todo & { machine: string })[] }[];
  };
}

describe("push token", () => {
  test("a new board enrols with the enrol key and its snapshot is kept", async () => {
    const res = await push("board-a1", "token-a-0123456789abcdef", snapshot("MacBook-Gun", [todo()]), { enrollKey: ENROLL_KEY });

    expect(res.status).toBe(200);
    const { boards: list } = await boards();
    expect(list).toHaveLength(1);
    expect(list[0]!.machine).toBe("MacBook-Gun");
    expect(list[0]!.offline).toBe(false);
    expect(list[0]!.todos.map((t) => t.title)).toEqual(["ใส่ BANK_SANDBOX_API_KEY"]);
  });
});

const byId = async (id: string) => (await boards()).boards.find((b) => b.id === id);

describe("push token (rejections)", () => {
  test("a wrong token for a known board is rejected and its snapshot stays", async () => {
    await push("board-b1", "token-b-0123456789abcdef", snapshot("Mini", [todo({ title: "ของเดิม" })]), {
      enrollKey: ENROLL_KEY,
    });

    const res = await push("board-b1", "someone-else-0123456789", snapshot("Mini", [todo({ title: "ของปลอม" })]), {
      enrollKey: ENROLL_KEY,
    });

    expect(res.status).toBe(401);
    expect((await byId("board-b1"))!.todos.map((t) => t.title)).toEqual(["ของเดิม"]);
  });

  test("a new board without the enrol key is rejected", async () => {
    const res = await push("board-c1", "token-c-0123456789abcdef", snapshot("Stranger", [todo()]));
    const wrongKey = await push("board-c1", "token-c-0123456789abcdef", snapshot("Stranger", [todo()]), {
      enrollKey: "guess",
    });

    expect(res.status).toBe(401);
    expect(wrongKey.status).toBe(401);
    expect(await byId("board-c1")).toBeUndefined();
  });

  test("once enrolled, the board pushes with its token alone and only the latest set is kept", async () => {
    const token = "token-d-0123456789abcdef";
    await push("board-d1", token, snapshot("Mini", [todo({ id: 1 }), todo({ id: 2, title: "อนุมัติแผน" })]), {
      enrollKey: ENROLL_KEY,
    });

    const res = await push("board-d1", token, snapshot("Mini", [todo({ id: 2, title: "อนุมัติแผน" })]));

    expect(res.status).toBe(200);
    expect((await byId("board-d1"))!.todos.map((t) => t.id)).toEqual([2]);
  });
});

describe("boards together", () => {
  test("todos from several boards are shown together, each with its machine name", async () => {
    await push("board-e1", "token-e1-0123456789abcdef", snapshot("Office-iMac", [todo({ title: "จาก iMac" })]), {
      enrollKey: ENROLL_KEY,
    });
    await push("board-e2", "token-e2-0123456789abcdef", snapshot("Home-Mini", [todo({ title: "จาก Mini", blocking: false })]), {
      enrollKey: ENROLL_KEY,
    });

    const list = (await boards()).boards;

    expect(list.find((b) => b.id === "board-e1")!.machine).toBe("Office-iMac");
    expect(list.find((b) => b.id === "board-e2")!.todos[0]!.title).toBe("จาก Mini");
  });

  test("fields outside the whitelist are never stored", async () => {
    const leaky = {
      ...todo(),
      detail: "รายละเอียดลับ",
      where: { file: "/Users/gun/Sites/pay-gw/.env", url: "https://bank.example/login" },
      options: [{ label: "ก" }],
      checklist: [{ text: "ขั้นที่ 1", done: false }],
    };

    await push("board-f1", "token-f-0123456789abcdef", { ...snapshot("Mini", [leaky as Todo]), path: "/Users/gun" }, {
      enrollKey: ENROLL_KEY,
    });

    const stored = await byId("board-f1");
    expect(Object.keys(stored!.todos[0]!).sort()).toEqual(
      ["agent", "blocking", "createdAt", "id", "project", "ticket", "title", "type"].sort(),
    );
    expect(JSON.stringify(stored)).not.toContain("/Users/gun");
    expect(JSON.stringify(stored)).not.toContain("รายละเอียดลับ");
  });
});

describe("delete", () => {
  test("a board deletes its own snapshot; a wrong token cannot", async () => {
    const token = "token-g-0123456789abcdef";
    await push("board-g1", token, snapshot("Mini", [todo()]), { enrollKey: ENROLL_KEY });

    const wrong = await call("/api/boards/board-g1", {
      method: "DELETE",
      headers: { authorization: "Bearer not-the-token-0123456789" },
    });
    expect(wrong.status).toBe(401);
    expect(await byId("board-g1")).toBeDefined();

    const res = await call("/api/boards/board-g1", { method: "DELETE", headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(204);
    expect(await byId("board-g1")).toBeUndefined();
  });

  test("after a delete the board must enrol again", async () => {
    const token = "token-h-0123456789abcdef";
    await push("board-h1", token, snapshot("Mini", [todo()]), { enrollKey: ENROLL_KEY });
    await call("/api/boards/board-h1", { method: "DELETE", headers: { authorization: `Bearer ${token}` } });

    expect((await push("board-h1", token, snapshot("Mini", [todo()]))).status).toBe(401);
  });
});

describe("read-only page", () => {
  const page = async () => {
    const res = await call("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    return res.text();
  };

  test("shows the latest todos split by blocking, with type, ระบบ, ref, Agent, age and machine", async () => {
    const token = "token-p-0123456789abcdef";
    const created = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
    await push("board-p1", token, snapshot("Page-Mac", [todo({ title: "เก่า" })]), { enrollKey: ENROLL_KEY });
    await push(
      "board-p1",
      token,
      snapshot("Page-Mac", [
        todo({ id: 7, type: "decision", title: "เลือก <ธนาคาร>", project: "PAY-GW", ticket: "PAY-GW-9", agent: "OpenCode", createdAt: created }),
        todo({ id: 8, type: "manual", title: "ส่งเอกสารให้ฝ่ายคลัง", project: "INV", ticket: null, agent: null, blocking: false }),
      ]),
    );

    const html = await page();

    const blockingAt = html.indexOf("Agent หยุดรออยู่");
    const laterAt = html.indexOf("ทำเมื่อสะดวก");
    expect(blockingAt).toBeGreaterThan(-1);
    expect(laterAt).toBeGreaterThan(blockingAt);
    const decisionAt = html.indexOf("เลือก &lt;ธนาคาร&gt;");
    expect(decisionAt).toBeGreaterThan(blockingAt);
    expect(decisionAt).toBeLessThan(laterAt);
    expect(html.indexOf("ส่งเอกสารให้ฝ่ายคลัง")).toBeGreaterThan(laterAt);
    expect(html).not.toContain("เก่า<");
    for (const text of ["ตัดสินใจ", "ทำแทน", "PAY-GW-9", "OpenCode", "3 ชม.", "Page-Mac", "INV"]) {
      expect(html).toContain(text);
    }
    expect(html).toContain("อัปเดตล่าสุด");
  });

  test("has no form, button, or script that could change anything", async () => {
    await push("board-p2", "token-p2-0123456789abcdef", snapshot("Page-Mini", [todo()]), { enrollKey: ENROLL_KEY });

    const html = await page();

    expect(html).not.toMatch(/<form|<button|<input|<script|<textarea|<select/i);
  });

  test("the page and the JSON accept no writes", async () => {
    for (const path of ["/", "/api/todos"]) {
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        expect((await call(path, { method })).status).toBe(405);
      }
    }
    expect((await call("/api/boards", { method: "POST" })).status).toBe(404);
  });
});

describe("offline", () => {
  afterEach(() => vi.useRealTimers());

  test("a board silent for longer than OFFLINE_AFTER_MINUTES shows as offline with its last update", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-16T08:00:00Z"));
    await push("board-o1", "token-o-0123456789abcdef", snapshot("Sleepy-Mac", [todo({ title: "ค้างไว้" })]), {
      enrollKey: ENROLL_KEY,
    });

    vi.setSystemTime(new Date("2026-12-16T08:14:00Z"));
    expect((await byId("board-o1"))!.offline).toBe(false);

    vi.setSystemTime(new Date("2026-12-16T09:00:00Z"));
    const board = await byId("board-o1");
    expect(board!.offline).toBe(true);
    expect(board!.receivedAt).toBe("2026-12-16T08:00:00.000Z");
    expect(board!.todos[0]!.title).toBe("ค้างไว้");

    const html = await (await call("/")).text();
    expect(html).toContain("ออฟไลน์");
    expect(html).toContain("อัปเดตล่าสุด 1 ชม.ที่แล้ว");
  });
});
