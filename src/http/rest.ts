import { BoardError, parseProjectFilter, type Board, type BoardErrorKind } from "../core/board.ts";
import type { Runner } from "../core/runner.ts";

/**
 * REST adapter: parse the request, call Board Core, map the result.
 * No domain rules live here.
 */

type CodeRequest = Request & { params: { code: string } };
type RefRequest = Request & { params: { ref: string } };

const STATUS: Record<BoardErrorKind, number> = {
  invalid: 400,
  "not-found": 404,
  conflict: 409,
  unauthorized: 401,
  forbidden: 403,
  unavailable: 503,
};

/** A route request with an `:id` path parameter. */
export type IdRequest = Request & { params: { id: string } };

export function restRoutes(board: Board, runner: Pick<Runner, "deleteTicket">) {
  return {
    "/api/projects": {
      GET: (req: Request) =>
        handle(() =>
          Response.json({ projects: board.listProjects(parseProjectFilter(new URL(req.url).searchParams)) }),
        ),
      POST: (req: Request) =>
        handle(async () => {
          const project = board.createProject(await readJson(req));
          return Response.json({ project }, { status: 201 });
        }),
    },
    "/api/projects/:code": {
      GET: (req: CodeRequest) =>
        handle(() => Response.json({ project: board.getProject(req.params.code) })),
      PATCH: (req: CodeRequest) =>
        handle(async () =>
          Response.json({ project: board.updateProject(req.params.code, await readJson(req), "owner") }),
        ),
    },
    "/api/projects/:code/checkin": {
      POST: (req: CodeRequest) => handle(() => Response.json({ project: board.checkIn(req.params.code) })),
    },
    "/api/projects/:code/unblock": {
      POST: (req: CodeRequest) => handle(() => Response.json({ project: board.unblock(req.params.code) })),
    },
    "/api/projects/:code/tickets": {
      GET: (req: CodeRequest) =>
        handle(() => Response.json({ tickets: board.listTickets(req.params.code) })),
      POST: (req: CodeRequest) =>
        handle(async () => {
          const ticket = board.createTicket(req.params.code, await readJson(req));
          return Response.json({ ticket }, { status: 201 });
        }),
    },
    "/api/tickets": {
      /** Every ระบบ's Tickets for the หน้า Sprint: `?project=&sprint=&type=&assignee=` */
      GET: (req: Request) =>
        handle(() => {
          const q = new URL(req.url).searchParams;
          const tickets = board.listBoardTickets({
            project: q.get("project"),
            sprint: q.get("sprint"),
            type: q.get("type"),
            assignee: q.get("assignee"),
          });
          return Response.json({ tickets });
        }),
    },
    "/api/tickets/:ref": {
      GET: (req: RefRequest) => handle(() => Response.json({ ticket: board.getTicket(req.params.ref) })),
      PATCH: (req: RefRequest) =>
        handle(async () =>
          Response.json({ ticket: board.updateTicket(req.params.ref, await readJson(req)) }),
        ),
      DELETE: (req: RefRequest) => handle(() => Response.json(runner.deleteTicket(req.params.ref))),
    },
  };
}

export function apiNotFound() {
  return Response.json({ error: { kind: "not-found", message: "ไม่พบ endpoint นี้" } }, { status: 404 });
}

/** A state-changing body that is not JSON (blocks cross-site text/plain form posts). */
class NotJson extends Error {}

export async function handle(fn: () => Response | Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof NotJson) {
      return Response.json({ error: { kind: "invalid", message: err.message } }, { status: 415 });
    }
    if (err instanceof BoardError) {
      return Response.json({ error: { kind: err.kind, message: err.message } }, { status: STATUS[err.kind] });
    }
    console.error(err);
    return Response.json({ error: { kind: "internal", message: "เกิดข้อผิดพลาดภายใน" } }, { status: 500 });
  }
}

export async function readJson(req: Request): Promise<any> {
  const type = req.headers.get("content-type") ?? "";
  if (!/^application\/json\s*(;|$)/i.test(type)) throw new NotJson("content-type ต้องเป็น application/json");
  try {
    const body = await req.json();
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new BoardError("invalid", "body ต้องเป็น JSON object");
  }
}
