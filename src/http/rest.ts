import { BoardError, type Board, type BoardErrorKind } from "../core/board.ts";

/**
 * REST adapter: parse the request, call Board Core, map the result.
 * No domain rules live here.
 */

type CodeRequest = Request & { params: { code: string } };

const STATUS: Record<BoardErrorKind, number> = {
  invalid: 400,
  "not-found": 404,
  conflict: 409,
  unauthorized: 401,
  forbidden: 403,
};

export function restRoutes(board: Board) {
  return {
    "/api/projects": {
      GET: () => handle(() => Response.json({ projects: board.listProjects() })),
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
          Response.json({ project: board.updateProject(req.params.code, await readJson(req)) }),
        ),
    },
  };
}

export function apiNotFound() {
  return Response.json({ error: { kind: "not-found", message: "ไม่พบ endpoint นี้" } }, { status: 404 });
}

export async function handle(fn: () => Response | Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof BoardError) {
      return Response.json({ error: { kind: err.kind, message: err.message } }, { status: STATUS[err.kind] });
    }
    console.error(err);
    return Response.json({ error: { kind: "internal", message: "เกิดข้อผิดพลาดภายใน" } }, { status: 500 });
  }
}

export async function readJson(req: Request): Promise<any> {
  try {
    const body = await req.json();
    if (typeof body !== "object" || body === null || Array.isArray(body)) throw new Error();
    return body;
  } catch {
    throw new BoardError("invalid", "body ต้องเป็น JSON object");
  }
}
