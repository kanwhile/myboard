import type { Attention } from "../core/attention.ts";
import type { Inbox } from "../core/inbox.ts";
import type { Messages } from "../core/messages.ts";
import type { PrSync } from "../core/pr-sync.ts";
import { parseProjectFilter } from "../core/board.ts";
import { handle, readJson, type IdRequest } from "./rest.ts";

/**
 * REST adapter for รอคุณ (Inbox), used by the owner's web page.
 * No route here takes a secret value; Board Core rejects unknown fields.
 */

type ItemRequest = Request & { params: { id: string; index: string } };

type RefRequest = Request & { params: { ref: string } };

export function inboxRoutes(inbox: Inbox, attention: Attention, prSync: PrSync, messages: Messages) {
  return {
    "/api/requests": {
      GET: (req: Request) =>
        handle(() => {
          const q = new URL(req.url).searchParams;
          return Response.json({ requests: inbox.list({ status: q.get("status"), project: q.get("project") }) });
        }),
      POST: (req: Request) =>
        handle(async () => Response.json({ request: inbox.addOwnTodo(await readJson(req)) }, { status: 201 })),
    },
    "/api/requests/summary": {
      GET: () => handle(() => Response.json(inbox.summary())),
    },
    "/api/attention": {
      GET: (req: Request) =>
        handle(() => Response.json({ projects: attention.list(parseProjectFilter(new URL(req.url).searchParams)) })),
    },
    "/api/requests/:id": {
      GET: (req: IdRequest) => handle(() => Response.json({ request: inbox.get(req.params.id) })),
      DELETE: (req: IdRequest) => handle(() => Response.json({ deleted: inbox.remove(req.params.id) })),
    },
    "/api/requests/:id/cancel": {
      POST: (req: IdRequest) => handle(async () => Response.json(inbox.cancel(req.params.id, await readJson(req)))),
    },
    "/api/requests/:id/messages": {
      POST: (req: IdRequest) =>
        handle(async () => Response.json({ message: messages.toTodo(req.params.id, await readJson(req)) }, { status: 201 })),
    },
    "/api/tickets/:ref/messages": {
      POST: (req: RefRequest) =>
        handle(async () => Response.json({ message: messages.toTicket(req.params.ref, await readJson(req)) }, { status: 201 })),
    },
    "/api/requests/:id/resolve": {
      POST: (req: IdRequest) =>
        handle(async () => Response.json(await prSync.resolve(req.params.id, await readJson(req)))),
    },
    "/api/requests/:id/checklist/:index": {
      POST: (req: ItemRequest) =>
        handle(async () =>
          Response.json(inbox.checkItem(req.params.id, Number(req.params.index), await readJson(req))),
        ),
    },
  };
}
