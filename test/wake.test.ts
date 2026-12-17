import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool } from "./agent-helpers.ts";

/**
 * Ticket 09 — the board wakes an Agent through its dispatch command.
 * Never the real openbot-cli: each test gets a fake executable that records its argv.
 */

let board: TestBoard;
let fakeDir: string;

afterEach(async () => {
  await board?.stop();
  if (fakeDir) rmSync(fakeDir, { recursive: true, force: true });
});

/** A fake `openbot-cli`: writes its argv (NUL-separated) to call-<pid>; `exit` / `stderr` / `sleep` shape the run. */
function fakeCli(opts: { exit?: number; stderr?: string; sleep?: number } = {}): string {
  fakeDir = mkdtempSync(join(tmpdir(), "devboard-wake-"));
  const path = join(fakeDir, "openbot-cli");
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      `printf '%s\\0' "$@" > "${fakeDir}/call-$$"`,
      opts.sleep ? `sleep ${opts.sleep}` : "",
      opts.stderr ? `echo '${opts.stderr}' >&2` : "",
      `exit ${opts.exit ?? 0}`,
    ].join("\n"),
  );
  chmodSync(path, 0o755);
  return path;
}

function calls(): string[][] {
  if (!fakeDir || !existsSync(fakeDir)) return [];
  return readdirSync(fakeDir)
    .filter((f) => f.startsWith("call-"))
    .map((f) => readFileSync(join(fakeDir, f), "utf8").split("\0").slice(0, -1));
}

async function until<T>(probe: () => Promise<T | undefined> | T | undefined, what: string): Promise<T> {
  for (let i = 0; i < 100; i++) {
    const v = await probe();
    if (v !== undefined) return v;
    await Bun.sleep(30);
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function activity(agentId: string): Promise<any[]> {
  const res = await board.get(`/api/activity?agent=${agentId}`);
  return (await res.json()).activity;
}

/** Wait until the board logged the outcome of a wake-up for this Agent. */
function wakeEntry(agentId: string) {
  return until(async () => (await activity(agentId)).find((e) => /^(คำสั่ง)?ปลุก /.test(e.text)), "wake activity");
}

async function boardWithAgent(dispatch: string[] | null, opts: { wakeTimeoutMs?: number } = {}) {
  board = await startTestBoard({ wakeTimeoutMs: opts.wakeTimeoutMs });
  await board.post("/api/projects", { code: "PAY-GW", name: "Payment Gateway" });
  const res = await board.post("/api/agents", { name: "OpenBot", kind: "openbot", dispatch: dispatch ?? undefined });
  const { agent, token } = await res.json();
  return { id: agent.id as string, token: token as string };
}

const blockingSecret = {
  type: "secret",
  project: "PAY-GW",
  title: "ใส่ BANK_SANDBOX_API_KEY ใน .env",
  where: { file: "~/Sites/pay-gw/.env", variable: "BANK_SANDBOX_API_KEY" },
  blocking: true,
};

async function fileTodo(token: string, input: Record<string, unknown> = blockingSecret): Promise<number> {
  const res = await callTool(board, token, "request_from_me", input);
  return res.structuredContent.request.id;
}

describe("closing a blocking todo", () => {
  test("runs the Agent's dispatch with a message naming what is done and a per-event id", async () => {
    const cli = fakeCli();
    const { id, token } = await boardWithAgent([cli, "run", "devboard"]);
    const todo = await fileTodo(token);

    expect((await board.post(`/api/requests/${todo}/resolve`, {})).status).toBe(200);

    const entry = await wakeEntry(id);
    const [argv] = calls();
    expect(argv!.slice(0, 2)).toEqual(["run", "devboard"]);
    const [message, flag, key] = argv!.slice(2);
    expect(message).toContain("ใส่ BANK_SANDBOX_API_KEY ใน .env");
    expect(message).toContain(`get_request`);
    expect(message).toContain(String(todo));
    expect(flag).toBe("--id");
    expect(key).toBe(`todo-${todo}`);
    expect(entry).toMatchObject({ project: "PAY-GW", agent: { id } });
    expect(entry.text).toContain("ปลุก OpenBot แล้ว");
  });
});

describe("sending a plan back", () => {
  test("runs the planner's dispatch with the owner's comment and an id for this send-back", async () => {
    const cli = fakeCli();
    const { id, token } = await boardWithAgent([cli, "run", "planner"]);
    const created = await callTool(board, token, "create_plan", {
      project: "PAY-GW",
      title: "Webhook ธนาคาร",
      tickets: [{ title: "รับ webhook" }],
    });
    const planId = created.structuredContent.plan.id;

    const res = await board.post(`/api/plans/${planId}/send-back`, { comment: "แยก sandbox กับ production" });
    expect(res.status).toBe(200);
    const { plan } = await res.json();

    await wakeEntry(id);
    const [argv] = calls();
    expect(argv!.slice(0, 2)).toEqual(["run", "planner"]);
    expect(argv![2]).toContain("แยก sandbox กับ production");
    expect(argv![2]).toContain(`get_plan(${planId})`);
    expect(argv!.slice(3)).toEqual(["--id", `plan-${planId}-${Date.parse(plan.updatedAt)}`]);
  });
});

describe("when waking fails", () => {
  test("a command that exits non-zero is logged with its reason and the todo still closes", async () => {
    const cli = fakeCli({ exit: 3, stderr: "no agent named devboard" });
    const { id, token } = await boardWithAgent([cli, "run", "devboard"]);
    const todo = await fileTodo(token);

    const res = await board.post(`/api/requests/${todo}/resolve`, {});

    expect(res.status).toBe(200);
    expect((await res.json()).request.status).toBe("done");
    const entry = await wakeEntry(id);
    expect(entry.text).toContain("ปลุก OpenBot ไม่สำเร็จ");
    expect(entry.text).toContain("exit 3");
    expect(entry.text).toContain("no agent named devboard");
  });

  test("a command that does not exist is logged as not found", async () => {
    fakeCli();
    const missing = join(fakeDir, "no-such-openbot-cli");
    const { id, token } = await boardWithAgent([missing, "run", "devboard"]);
    const todo = await fileTodo(token);

    expect((await board.post(`/api/requests/${todo}/resolve`, {})).status).toBe(200);

    const entry = await wakeEntry(id);
    expect(entry.text).toContain("ปลุก OpenBot ไม่สำเร็จ");
    expect(entry.text).toContain(`ไม่พบคำสั่ง ${missing}`);
  });

  test("a command still running after the timeout counts as woken and is left running", async () => {
    const cli = fakeCli({ sleep: 1 });
    const { id, token } = await boardWithAgent([cli, "run", "devboard"], { wakeTimeoutMs: 100 });
    const todo = await fileTodo(token);

    await board.post(`/api/requests/${todo}/resolve`, {});

    const entry = await wakeEntry(id);
    expect(entry.text).toContain("ปลุก OpenBot แล้ว");
    expect(entry.text).toContain("ยังทำงานอยู่");
  });
});

describe("who is not woken", () => {
  test("an Agent with no dispatch is never called and nothing is logged as a wake-up", async () => {
    fakeCli();
    const { id, token } = await boardWithAgent(null);
    const todo = await fileTodo(token);

    expect((await board.post(`/api/requests/${todo}/resolve`, {})).status).toBe(200);

    await Bun.sleep(150);
    expect(calls()).toEqual([]);
    expect((await activity(id)).some((e) => /^(คำสั่ง)?ปลุก /.test(e.text))).toBe(false);
  });

  test("an Agent still waiting on another blocking todo is woken only when the last one closes", async () => {
    const cli = fakeCli();
    const { id, token } = await boardWithAgent([cli, "run", "devboard"]);
    const first = await fileTodo(token);
    const second = await fileTodo(token, { ...blockingSecret, title: "ใส่ BANK_SANDBOX_SECRET ใน .env", where: { file: "~/Sites/pay-gw/.env", variable: "BANK_SANDBOX_SECRET" } });

    expect((await board.post(`/api/requests/${first}/resolve`, {})).status).toBe(200);
    await Bun.sleep(150);
    expect(calls()).toEqual([]);

    expect((await board.post(`/api/requests/${second}/resolve`, {})).status).toBe(200);
    await wakeEntry(id);
    expect(calls()).toHaveLength(1);
    expect(calls()[0]!.at(-1)).toBe(`todo-${second}`);
  });

  test("closing a todo that does not block the Agent does not wake it", async () => {
    const cli = fakeCli();
    const { token } = await boardWithAgent([cli, "run", "devboard"]);
    const todo = await fileTodo(token, { ...blockingSecret, blocking: false });

    expect((await board.post(`/api/requests/${todo}/resolve`, {})).status).toBe(200);

    await Bun.sleep(150);
    expect(calls()).toEqual([]);
  });

  test("a revoked Agent is not woken", async () => {
    const cli = fakeCli();
    const { id, token } = await boardWithAgent([cli, "run", "devboard"]);
    const todo = await fileTodo(token);
    await fetch(`${board.url}/api/agents/${id}`, { method: "DELETE" });

    expect((await board.post(`/api/requests/${todo}/resolve`, {})).status).toBe(200);

    await Bun.sleep(150);
    expect(calls()).toEqual([]);
  });
});

describe("the dispatch setting", () => {
  test("the owner sets, changes and clears an Agent's dispatch; waking follows the setting", async () => {
    const cli = fakeCli();
    const { id, token } = await boardWithAgent(null);

    const set = await board.patch(`/api/agents/${id}`, { dispatch: [cli, "run", "planner-th"] });
    expect(set.status).toBe(200);
    expect((await set.json()).agent.dispatch).toEqual([cli, "run", "planner-th"]);

    await board.post(`/api/requests/${await fileTodo(token)}/resolve`, {});
    await wakeEntry(id);
    expect(calls()[0]!.slice(0, 2)).toEqual(["run", "planner-th"]);

    const cleared = await board.patch(`/api/agents/${id}`, { dispatch: null });
    expect((await cleared.json()).agent.dispatch).toBeNull();
    const { agent } = await (await board.get(`/api/agents/${id}`)).json();
    expect(agent.dispatch).toBeNull();
  });

  test("a dispatch that is not a list of words is rejected", async () => {
    const { id } = await boardWithAgent(null);

    for (const dispatch of ["openbot-cli run x", [], [""], [1]]) {
      const res = await board.patch(`/api/agents/${id}`, { dispatch });
      expect(res.status).toBe(400);
    }
    const unknown = await board.patch(`/api/agents/${id}`, { name: "x" });
    expect(unknown.status).toBe(400);
  });
});

describe("stopping the board", () => {
  test("a wake-up still in flight is let go: stop returns promptly and nothing is written after it", async () => {
    const cli = fakeCli({ sleep: 1, exit: 3, stderr: "late failure" });
    const { token } = await boardWithAgent([cli, "run", "devboard"], { wakeTimeoutMs: 5_000 });
    const todo = await fileTodo(token);
    const errors: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => void errors.push(args);
    try {
      await board.post(`/api/requests/${todo}/resolve`, {});
      await until(() => (calls().length ? true : undefined), "the wake command to start");

      const started = Date.now();
      await board.stop();
      expect(Date.now() - started).toBeLessThan(1_000);

      await Bun.sleep(1_300); // the fake command exits (non-zero) after the board is gone
      expect(errors).toEqual([]);
    } finally {
      console.error = original;
    }
  });
});
