/**
 * Todo Mirror — a read-only copy of the open todos ("รอคุณ") of every board
 * that pushes here (ADR-0003). Boards push out; nothing here ever calls a board.
 *
 *   PUT    /api/boards/:id   a board replaces its snapshot   (Bearer push token; X-Enroll-Key the first time)
 *   DELETE /api/boards/:id   a board removes its snapshot    (Bearer push token)
 *   GET    /api/todos        every board's latest snapshot, JSON   (behind Cloudflare Access)
 *   GET    /                 the same as a mobile page             (behind Cloudflare Access)
 *
 * The page and `/api/todos` have no way to change anything.
 */
import { DurableObject } from "cloudflare:workers";
import { renderPage } from "./page.ts";
import { parseSnapshot, type Snapshot } from "./snapshot.ts";

export type Env = {
  MIRROR: DurableObjectNamespace<MirrorStore>;
  /** Secret. A board that is not known yet must send it once (`X-Enroll-Key`). */
  ENROLL_KEY?: string;
  OFFLINE_AFTER_MINUTES?: string;
};

/** One board's latest snapshot as the mirror keeps it. */
export type StoredBoard = Snapshot & { id: string; receivedAt: string };

export type BoardView = StoredBoard & { offline: boolean };

type PutResult = "ok" | "unauthorized";

/** All boards live in one Durable Object: a handful of boards, read together. */
export class MirrorStore extends DurableObject<Env> {
  async putSnapshot(id: string, tokenHash: string, enrolled: boolean, board: StoredBoard): Promise<PutResult> {
    const known = await this.ctx.storage.get<string>(`token:${id}`);
    if (known === undefined ? !enrolled : known !== tokenHash) return "unauthorized";
    await this.ctx.storage.put({ [`token:${id}`]: tokenHash, [`board:${id}`]: board });
    return "ok";
  }

  async deleteBoard(id: string, tokenHash: string): Promise<PutResult> {
    const known = await this.ctx.storage.get<string>(`token:${id}`);
    if (known === undefined || known !== tokenHash) return "unauthorized";
    await this.ctx.storage.delete([`token:${id}`, `board:${id}`]);
    return "ok";
  }

  async listBoards(): Promise<StoredBoard[]> {
    const rows = await this.ctx.storage.list<StoredBoard>({ prefix: "board:" });
    return [...rows.values()];
  }
}

const BOARD_PATH = /^\/api\/boards\/([A-Za-z0-9_-]{8,64})$/;
const MAX_BODY = 256 * 1024;

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    const store = env.MIRROR.get(env.MIRROR.idFromName("mirror"));

    const boardPath = BOARD_PATH.exec(url.pathname);
    if (boardPath) {
      const id = boardPath[1]!;
      if (request.method === "PUT") return putBoard(request, env, store, id);
      if (request.method === "DELETE") return deleteBoard(request, store, id);
      return methodNotAllowed("PUT, DELETE");
    }

    if (url.pathname === "/api/todos" || url.pathname === "/") {
      if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed("GET");
      const boards = withOffline(await store.listBoards(), env, new Date());
      if (url.pathname === "/api/todos") return Response.json({ boards }, { headers: noStore });
      return new Response(renderPage(boards, new Date()), {
        headers: { "content-type": "text/html; charset=utf-8", ...noStore, ...pageSecurity },
      });
    }

    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;

async function putBoard(request: Request, env: Env, store: DurableObjectStub<MirrorStore>, id: string) {
  const tokenHash = await bearerHash(request);
  if (!tokenHash) return unauthorized();
  const text = await request.text();
  if (text.length > MAX_BODY) return Response.json({ error: "snapshot ใหญ่เกินไป" }, { status: 413 });
  let snapshot: Snapshot;
  try {
    snapshot = parseSnapshot(JSON.parse(text));
  } catch (err) {
    return Response.json({ error: err instanceof Error ? err.message : "snapshot ไม่ถูกต้อง" }, { status: 400 });
  }
  const enrolled = await enrollKeyMatches(request, env);
  const result = await store.putSnapshot(id, tokenHash, enrolled, {
    ...snapshot,
    id,
    receivedAt: new Date().toISOString(),
  });
  if (result === "unauthorized") return unauthorized();
  return Response.json({ ok: true, todos: snapshot.todos.length });
}

async function deleteBoard(request: Request, store: DurableObjectStub<MirrorStore>, id: string) {
  const tokenHash = await bearerHash(request);
  if (!tokenHash) return unauthorized();
  if ((await store.deleteBoard(id, tokenHash)) === "unauthorized") return unauthorized();
  return new Response(null, { status: 204 });
}

function withOffline(boards: StoredBoard[], env: Env, now: Date): BoardView[] {
  const minutes = Number(env.OFFLINE_AFTER_MINUTES) || 15;
  return boards
    .map((b) => ({ ...b, offline: now.getTime() - Date.parse(b.receivedAt) > minutes * 60_000 }))
    .sort((a, b) => a.machine.localeCompare(b.machine));
}

/** SHA-256 of the Bearer token; the mirror never keeps the token itself. */
async function bearerHash(request: Request): Promise<string | null> {
  const m = /^Bearer\s+(\S{16,256})$/.exec(request.headers.get("authorization") ?? "");
  return m ? sha256(m[1]!) : null;
}

async function enrollKeyMatches(request: Request, env: Env): Promise<boolean> {
  const given = request.headers.get("x-enroll-key");
  if (!env.ENROLL_KEY || !given) return false; // no key configured → no board can enrol
  // Compare digests so the comparison time does not depend on the key.
  return (await sha256(given)) === (await sha256(env.ENROLL_KEY));
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const noStore = { "cache-control": "no-store" };
const pageSecurity = {
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

const unauthorized = () => Response.json({ error: "push token ไม่ถูกต้อง" }, { status: 401 });
const methodNotAllowed = (allow: string) =>
  new Response("Method not allowed", { status: 405, headers: { allow } });
