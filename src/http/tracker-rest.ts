import type { Runner } from "../core/runner.ts";
import type { Tracker } from "../core/tracker.ts";
import { handle } from "./rest.ts";

/**
 * REST adapter for the owner's side of the tracker: the คิว tab and
 * "หยิบ Ticket นี้" / "▶ รัน". No domain rules live here.
 */

type RefRequest = Request & { params: { ref: string } };

export function trackerRoutes(tracker: Tracker, runner: Runner) {
  return {
    "/api/task-queue.md": {
      GET: (req: Request) =>
        handle(
          () =>
            new Response(tracker.sampleConfig(new URL(req.url).searchParams.get("project")), {
              headers: { "content-type": "text/markdown; charset=utf-8" },
            }),
        ),
    },
    "/api/queue": {
      GET: () => handle(() => Response.json(tracker.queue())),
    },
    "/api/tickets/:ref/pick": {
      POST: (req: RefRequest) => handle(() => Response.json(tracker.pick(req.params.ref))),
    },
    "/api/tickets/:ref/run": {
      POST: (req: RefRequest) => handle(async () => Response.json(await runner.start(req.params.ref))),
    },
    "/api/tickets/:ref/requeue": {
      POST: (req: RefRequest) => handle(() => Response.json(tracker.requeue(req.params.ref))),
    },
  };
}
