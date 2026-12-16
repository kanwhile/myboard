import type { Notes } from "../core/notes.ts";
import { exportNotes } from "../core/notes-export.ts";
import { handle, readJson } from "./rest.ts";

/**
 * REST adapter for คลังโน้ต (Notes), used by the owner's web page.
 * No domain rules live here: Board Core validates, defaults and warns.
 */

type IdRequest = Request & { params: { id: string } };

/** `?archived=true` / `=1` turns a filter on; anything else leaves it off. */
function flag(value: string | null): boolean {
  return value === "true" || value === "1";
}

export function noteRoutes(notes: Notes) {
  return {
    "/api/notes": {
      GET: (req: Request) =>
        handle(() => {
          const q = new URL(req.url).searchParams;
          return Response.json({
            notes: notes.list({
              q: q.get("q"),
              about: q.get("about"),
              kind: q.get("kind"),
              project: q.get("project"),
              tag: q.get("tag"),
              author: q.get("author"),
              unreviewed: flag(q.get("unreviewed")),
              archived: flag(q.get("archived")),
            }),
          });
        }),
      POST: (req: Request) => handle(async () => Response.json(notes.addOwnNote(await readJson(req)), { status: 201 })),
    },
    "/api/notes/sources": {
      GET: () => handle(() => Response.json({ sources: notes.sources() })),
    },
    "/api/notes/export": {
      GET: () =>
        handle(async () => {
          const { fileName, body } = await exportNotes(notes);
          return new Response(body, {
            headers: {
              "content-type": "application/gzip",
              "content-disposition": `attachment; filename="${fileName}"`,
              "cache-control": "no-store",
            },
          });
        }),
    },
    "/api/notes/:id": {
      GET: (req: IdRequest) => handle(() => Response.json({ note: notes.get(req.params.id) })),
      PATCH: (req: IdRequest) => handle(async () => Response.json(notes.update(req.params.id, await readJson(req)))),
      DELETE: (req: IdRequest) => handle(() => Response.json({ note: notes.remove(req.params.id) })),
    },
    "/api/notes/:id/review": {
      POST: (req: IdRequest) => handle(() => Response.json({ note: notes.review(req.params.id) })),
    },
  };
}
