import type { Plans } from "../core/plans.ts";
import { handle, readJson } from "./rest.ts";

/**
 * REST adapter for แผน (Plan), used by the owner's review page.
 * Editing a draft's fields goes through PATCH /api/tickets/:ref.
 */

type IdRequest = Request & { params: { id: string } };
type TicketRequest = Request & { params: { id: string; ref: string } };

export function planRoutes(plans: Plans) {
  return {
    "/api/plans": {
      GET: (req: Request) =>
        handle(() => Response.json({ plans: plans.listOpen({ project: new URL(req.url).searchParams.get("project") }) })),
    },
    "/api/plans/:id": {
      GET: (req: IdRequest) => handle(() => Response.json({ plan: plans.get(req.params.id) })),
    },
    "/api/plans/:id/approve": {
      POST: (req: IdRequest) =>
        handle(async () => Response.json({ plan: plans.approve(req.params.id, await readJson(req)) })),
    },
    "/api/plans/:id/send-back": {
      POST: (req: IdRequest) =>
        handle(async () => Response.json({ plan: plans.sendBack(req.params.id, await readJson(req)) })),
    },
    "/api/plans/:id/order": {
      POST: (req: IdRequest) =>
        handle(async () => Response.json({ plan: plans.reorder(req.params.id, await readJson(req)) })),
    },
    "/api/plans/:id/tickets/:ref": {
      DELETE: (req: TicketRequest) =>
        handle(() => Response.json({ plan: plans.removeTicket(req.params.id, req.params.ref) })),
    },
  };
}
