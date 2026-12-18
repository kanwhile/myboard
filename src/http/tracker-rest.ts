import type { Messages } from "../core/messages.ts";
import type { Runner } from "../core/runner.ts";
import type { Tracker } from "../core/tracker.ts";
import { handle, readJson } from "./rest.ts";

/**
 * REST adapter for the owner's side of the tracker: the คิว tab and
 * "หยิบ Ticket นี้" / "รัน", and a message to the Agent on a Ticket. No domain rules live here.
 */

type RefRequest = Request & { params: { ref: string } };

export function trackerRoutes(tracker: Tracker, runner: Runner, messages: Messages) {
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
      /** Where the run would go and whether the owner has to choose a machine first. */
      GET: (req: RefRequest) => handle(() => Response.json(runner.where(req.params.ref))),
      POST: (req: RefRequest, server?: { timeout(req: Request, seconds: number): void }) =>
        handle(async () => {
          // `{ machine? }`; older callers send no body. On another machine the answer may take a minute.
          server?.timeout(req, 0);
          const body = req.headers.get("content-type") ? await readJson(req) : {};
          return Response.json(await runner.start(req.params.ref, { machine: body.machine }));
        }),
    },
    "/api/tickets/:ref/run/log": {
      GET: (req: RefRequest) => handle(() => Response.json(runner.runLog(req.params.ref))),
    },
    "/api/tickets/:ref/run/stop": {
      POST: (req: RefRequest) => handle(() => Response.json(runner.halt(req.params.ref))),
    },
    "/api/tickets/:ref/messages": {
      POST: (req: RefRequest) =>
        handle(async () => Response.json(messages.toTicket(req.params.ref, await readJson(req)), { status: 201 })),
    },
    "/api/tickets/:ref/requeue": {
      POST: (req: RefRequest) => handle(() => Response.json(tracker.requeue(req.params.ref))),
    },
  };
}
