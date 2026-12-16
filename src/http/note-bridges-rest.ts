import type { NoteBridges } from "../core/note-bridges.ts";
import { handle, readJson } from "./rest.ts";

/**
 * REST adapter for the คลังโน้ต bridges (second brain ticket 04). Thin: Board
 * Core decides what may be lifted or turned into work.
 */

type IdRequest = Request & { params: { id: string } };

/** 201 when a note was made, 200 when the same thing was lifted before. */
function lifted(result: { note: unknown; warnings: string[]; created: boolean }) {
  return Response.json({ note: result.note, warnings: result.warnings }, { status: result.created ? 201 : 200 });
}

/** A body is optional here; when one is sent it must be JSON. */
async function optionalJson(req: Request): Promise<Record<string, unknown>> {
  if (!req.headers.get("content-type") && !(await req.clone().text())) return {};
  return readJson(req);
}

export function noteBridgeRoutes(bridges: NoteBridges) {
  return {
    "/api/notes/from-request/:id": {
      POST: (req: IdRequest) => handle(() => lifted(bridges.fromRequest(req.params.id))),
    },
    "/api/notes/from-activity/:id": {
      POST: (req: IdRequest) => handle(() => lifted(bridges.fromActivity(req.params.id))),
    },
    "/api/notes/:id/to-project": {
      POST: (req: IdRequest) =>
        handle(async () => Response.json(bridges.toProject(req.params.id, await readJson(req)), { status: 201 })),
    },
    "/api/notes/:id/to-plan": {
      POST: (req: IdRequest) => handle(async () => Response.json(bridges.toPlan(req.params.id, await optionalJson(req)))),
    },
  };
}
