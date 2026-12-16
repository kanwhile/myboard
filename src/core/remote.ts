import type { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { BoardError } from "./board.ts";
import type { ChangeFeed } from "./changes.ts";
import type { Inbox } from "./inbox.ts";
import type { RequestType } from "./request-domain.ts";

/**
 * กระจก todo (ADR-0003). When the owner turns it on, the board pushes its open
 * todos out to a Todo Mirror (mirror/ — a Cloudflare Worker): the whole set,
 * debounced after every todo change, plus a heartbeat. Outbound only — the
 * mirror has no way to call back. Off by default.
 *
 * A snapshot carries only the whitelisted fields below: no detail, where
 * (path / URL), options or checklist.
 */

export type MirrorTodo = {
  id: number;
  type: RequestType;
  title: string;
  project: string | null;
  ticket: string | null;
  agent: string | null;
  blocking: boolean;
  createdAt: string;
};

export type MirrorSnapshot = { machine: string; sentAt: string; todos: MirrorTodo[] };

export type RemoteOptions = {
  /** Wait this long after a todo change before pushing (changes in between share one push). */
  debounceMs?: number;
  /** Push the set again this often even without changes, so the mirror knows the board is up. */
  heartbeatMs?: number;
  /** First retry after a failed push; doubles up to `heartbeatMs`. */
  retryMs?: number;
  /** Machine name shown on the mirror; defaults to the host name. */
  machine?: string;
};

export type RemoteStatus = {
  enabled: boolean;
  url: string | null;
  machine: string | null;
  enabledAt: string | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  /** Why the last push failed; null after a success. */
  lastError: string | null;
};

export type DisableResult = RemoteStatus & {
  /** Whether the mirror confirmed it deleted this board's snapshot. */
  deleted: boolean;
  deleteError: string | null;
};

type Row = {
  url: string;
  board_id: string;
  machine: string;
  push_token: string;
  enabled_at: string;
  last_attempt_at: string | null;
  last_success_at: string | null;
  last_error: string | null;
};

type PushResult = { ok: true } | { ok: false; error: string };

const TIMEOUT_MS = 10_000;

export type RemoteMirror = ReturnType<typeof createRemoteMirror>;

export function createRemoteMirror(
  db: Database,
  inbox: Inbox,
  changes: ChangeFeed,
  now: () => Date = () => new Date(),
  options: RemoteOptions = {},
) {
  const debounceMs = options.debounceMs ?? 2_000;
  const heartbeatMs = options.heartbeatMs ?? 5 * 60_000;
  const retryMs = options.retryMs ?? 30_000;

  let pending: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;
  let again = false;
  let retryDelay = retryMs;
  let stopped = false;

  const config = () => db.query("SELECT * FROM remote_mirror WHERE id = 1").get() as Row | null;

  function snapshot(machine: string): MirrorSnapshot {
    const todos = inbox.list({ status: "open" }).map(
      (r): MirrorTodo => ({
        id: r.id,
        type: r.type,
        title: r.title,
        project: r.project,
        ticket: r.ticket,
        agent: r.agent?.name ?? null,
        blocking: r.blocking,
        createdAt: r.createdAt,
      }),
    );
    return { machine, sentAt: now().toISOString(), todos };
  }

  async function put(cfg: Pick<Row, "url" | "board_id" | "machine" | "push_token">, enrollKey?: string): Promise<PushResult> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      authorization: `Bearer ${cfg.push_token}`,
    };
    if (enrollKey) headers["x-enroll-key"] = enrollKey;
    return request(`${cfg.url}/api/boards/${cfg.board_id}`, {
      method: "PUT",
      headers,
      body: JSON.stringify(snapshot(cfg.machine)),
    });
  }

  function record(result: PushResult) {
    const at = now().toISOString();
    db.query(
      `UPDATE remote_mirror SET last_attempt_at = ?, last_success_at = CASE WHEN ? THEN ? ELSE last_success_at END,
         last_error = ? WHERE id = 1`,
    ).run(at, result.ok ? 1 : 0, at, result.ok ? null : result.error);
  }

  /** Push the current set now; on failure try again later. Never throws. */
  async function flush(): Promise<void> {
    if (stopped) return;
    if (inFlight) {
      again = true;
      return inFlight;
    }
    inFlight = (async () => {
      const cfg = stopped ? null : config();
      if (!cfg) return;
      const result = await put(cfg);
      if (stopped || !config()) return; // stopped or disabled meanwhile
      record(result);
      if (result.ok) {
        retryDelay = retryMs;
      } else {
        schedule(retryDelay);
        retryDelay = Math.min(retryDelay * 2, heartbeatMs);
      }
    })();
    try {
      await inFlight;
    } finally {
      inFlight = null;
    }
    if (again) {
      again = false;
      schedule(0);
    }
  }

  function schedule(delay: number) {
    if (stopped) return;
    if (pending) clearTimeout(pending);
    pending = setTimeout(() => {
      pending = null;
      void flush();
    }, delay);
  }

  const unsubscribe = changes.subscribe((change) => {
    if (!stopped && change.type.startsWith("todo.") && config()) schedule(debounceMs);
  });
  const heartbeat = setInterval(() => {
    if (!stopped && config()) void flush();
  }, heartbeatMs);

  function status(): RemoteStatus {
    const cfg = config();
    return {
      enabled: cfg !== null,
      url: cfg?.url ?? null,
      machine: cfg?.machine ?? null,
      enabledAt: cfg?.enabled_at ?? null,
      lastAttemptAt: cfg?.last_attempt_at ?? null,
      lastSuccessAt: cfg?.last_success_at ?? null,
      lastError: cfg?.last_error ?? null,
    };
  }

  /** Turn the mirror on: enrol with the mirror's enrol key and send the first snapshot. */
  async function enable(input: Record<string, unknown>): Promise<RemoteStatus> {
    rejectUnknownKeys(input, ["url", "enrollKey", "machine"]);
    if (config()) throw new BoardError("conflict", "กระจก todo เปิดอยู่แล้ว — ปิดก่อน (devboard remote disable)");
    const url = mirrorUrl(input.url);
    if (typeof input.enrollKey !== "string" || input.enrollKey.trim() === "") {
      throw new BoardError("invalid", "ต้องระบุ enrollKey (ENROLL_KEY ที่ตั้งไว้ในกระจก)");
    }
    const machine = machineName(input.machine ?? options.machine ?? hostname());
    const cfg = {
      url,
      board_id: randomBytes(12).toString("base64url"),
      machine,
      push_token: randomBytes(32).toString("base64url"),
    };
    const result = await put(cfg, input.enrollKey.trim());
    if (!result.ok) throw new BoardError("invalid", `ส่งครั้งแรกไม่สำเร็จ: ${result.error}`);
    const at = now().toISOString();
    db.query(
      `INSERT INTO remote_mirror (id, url, board_id, machine, push_token, enabled_at, last_attempt_at, last_success_at)
       VALUES (1, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(cfg.url, cfg.board_id, cfg.machine, cfg.push_token, at, at, at);
    retryDelay = retryMs;
    return status();
  }

  /** Stop pushing and ask the mirror to delete this board's snapshot. */
  async function disable(): Promise<DisableResult> {
    const cfg = config();
    if (!cfg) return { ...status(), deleted: false, deleteError: null };
    db.query("DELETE FROM remote_mirror WHERE id = 1").run();
    if (pending) clearTimeout(pending);
    pending = null;
    await inFlight;
    const result = await request(`${cfg.url}/api/boards/${cfg.board_id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${cfg.push_token}` },
    });
    return { ...status(), deleted: result.ok, deleteError: result.ok ? null : result.error };
  }

  function stop() {
    stopped = true;
    unsubscribe();
    clearInterval(heartbeat);
    if (pending) clearTimeout(pending);
  }

  // A board restarted while enabled tells the mirror it is back.
  if (config()) schedule(0);

  return { status, enable, disable, stop };
}

async function request(url: string, init: RequestInit): Promise<PushResult> {
  try {
    const res = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok) return { ok: true };
    let detail = "";
    try {
      const body = (await res.json()) as { error?: unknown };
      if (typeof body.error === "string") detail = ` ${body.error}`;
    } catch {
      // not JSON
    }
    return { ok: false, error: `HTTP ${res.status}${detail}` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function mirrorUrl(value: unknown): string {
  if (typeof value !== "string" || !/^https?:\/\/[^\s/]+/i.test(value.trim())) {
    throw new BoardError("invalid", "url ต้องเป็นที่อยู่ของกระจก เช่น https://devboard-mirror.example.workers.dev");
  }
  return value.trim().replace(/\/+$/, "");
}

function machineName(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") throw new BoardError("invalid", "machine ต้องเป็นข้อความ");
  return value.trim().slice(0, 100);
}

function rejectUnknownKeys(input: Record<string, unknown>, allowed: string[]) {
  const unknown = Object.keys(input).filter((k) => !allowed.includes(k));
  if (unknown.length) throw new BoardError("invalid", `ไม่รู้จักฟิลด์: ${unknown.join(", ")}`);
}
