import type { Notes } from "../core/notes.ts";
import { handle, readJson } from "./rest.ts";

/**
 * REST adapter for คลังโน้ต (Notes), used by the owner's web page.
 * No domain rules live here: Board Core validates, defaults and warns.
 */

type IdRequest = Request & { params: { id: string } };

export function noteRoutes(notes: Notes) {
  return {
    "/api/notes": {
      POST: (req: Request) => handle(async () => Response.json(notes.addOwnNote(await readJson(req)), { status: 201 })),
    },
    "/api/notes/:id": {
      GET: (req: IdRequest) => handle(() => Response.json({ note: notes.get(req.params.id) })),
    },
  };
}
