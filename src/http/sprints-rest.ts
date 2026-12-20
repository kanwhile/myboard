import type { Board } from "../core/board.ts";
import type { Sprints } from "../core/sprints.ts";
import { handle, readJson, type IdRequest } from "./rest.ts";

/**
 * REST adapter for the owner's side of the Sprint Board: Sprints (create, edit,
 * start, close) and moving many Tickets to another รอบ UAT. No domain rules live here.
 */
export function sprintRoutes(sprints: Sprints, board: Board) {
  return {
    "/api/sprints": {
      GET: () => handle(() => Response.json(sprints.list())),
      POST: (req: Request) =>
        handle(async () => Response.json({ sprint: sprints.create(await readJson(req)) }, { status: 201 })),
    },
    "/api/sprints/:id": {
      GET: (req: IdRequest) => handle(() => Response.json({ sprint: sprints.get(req.params.id) })),
      PATCH: (req: IdRequest) =>
        handle(async () => Response.json({ sprint: sprints.update(req.params.id, await readJson(req)) })),
    },
    "/api/sprints/:id/start": {
      POST: (req: IdRequest) => handle(() => Response.json({ sprint: sprints.start(req.params.id) })),
    },
    "/api/sprints/:id/close": {
      POST: (req: IdRequest) => handle(async () => Response.json(sprints.close(req.params.id, await readJson(req)))),
    },
    "/api/uat-releases/move": {
      /** `{ refs: string[], to: "uat-YYYY.MM.DD-N" | null }` */
      POST: (req: Request) =>
        handle(async () => Response.json({ tickets: board.moveTicketsToUatRelease(await readJson(req)) })),
    },
  };
}
