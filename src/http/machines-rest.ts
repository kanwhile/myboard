import type { WorktreeCleanup } from "../core/cleanup.ts";
import type { Machines } from "../core/machines.ts";
import type { Runner } from "../core/runner.ts";
import type { Machine } from "../core/machine-domain.ts";
import { PROTOCOL_MISMATCH, RUNNER_PROTOCOL, RUNNER_PROTOCOL_HEADER, RUNNER_VERSION_HEADER } from "../core/runner-protocol.ts";
import { bearer } from "./mcp.ts";
import { apiNotFound, handle, readJson } from "./rest.ts";

/**
 * REST adapter for เครื่อง (ADR-0007).
 *
 *   /api/machines*   the owner (page and `devboard machine …`); no token, loopback only
 *   /api/runner/*    a ตัวรันประจำเครื่อง; the contract is in src/core/runner-protocol.ts
 */

type NameRequest = Request & { params: { name: string } };
type CodeRequest = Request & { params: { code: string } };
type JobRequest = Request & { params: { id: string } };
type RefRequest = Request & { params: { ref: string } };
type Server = { timeout(req: Request, seconds: number): void };

export function machineRoutes(machines: Machines, runner: Runner) {
  return {
    "/api/machines": {
      GET: () => handle(() => Response.json({ machines: machines.listMachines() })),
      POST: (req: Request) =>
        handle(async () => Response.json(machines.addMachine(await readJson(req)), { status: 201 })),
    },
    /** Runs still open on the machine: what removing it would close (asked before removing). */
    "/api/machines/:name/runs": {
      GET: (req: NameRequest) => handle(() => Response.json({ runs: runner.openRunsOn(req.params.name) })),
    },
    "/api/machines/:name": {
      GET: (req: NameRequest) => handle(() => Response.json({ machine: machines.getMachine(req.params.name) })),
      DELETE: (req: NameRequest) =>
        handle(() => {
          machines.removeMachine(req.params.name);
          return new Response(null, { status: 204 });
        }),
    },
  };
}

/**
 * Wrap a `/api/runner/*` handler: Bearer token of a เครื่อง that is not removed,
 * then the protocol number, then the เครื่อง counts as seen (unless `seen: false`).
 * The handler gets the เครื่อง the request came from. Every runner route goes through this.
 */
export function runnerRoute<R extends Request = Request>(
  machines: Machines,
  handler: (machine: Machine, req: R, server?: Server) => Response | Promise<Response>,
  /** `seen: false` — a question from a CLI on that machine, not from its running runner: it stays "ไม่ได้ต่อ". */
  options: { seen?: boolean } = {},
) {
  return (req: R, server?: Server) =>
    handle(() => {
      const machine = machines.authenticate(bearer(req));
      if (req.headers.get(RUNNER_PROTOCOL_HEADER) !== String(RUNNER_PROTOCOL)) {
        return Response.json(
          {
            error: {
              kind: PROTOCOL_MISMATCH,
              protocol: RUNNER_PROTOCOL,
              message: `ตัวรันของเครื่อง ${machine.name} ใช้ protocol คนละรุ่นกับบอร์ด (บอร์ดใช้ ${RUNNER_PROTOCOL}) — รัน devboard update ทั้งที่เครื่องนี้และเครื่อง server ให้เป็นเวอร์ชันเดียวกัน`,
            },
          },
          { status: 426 },
        );
      }
      if (options.seen === false) return handler(machine, req, server);
      const version = (req.headers.get(RUNNER_VERSION_HEADER) ?? "").slice(0, 40);
      return handler(machines.seen(machine.id, version), req, server);
    });
}

export function runnerRoutes(machines: Machines, runner: Runner, cleanup: WorktreeCleanup) {
  const ok = () => Response.json({ ok: true });
  /** A report about one job, from the machine's running runner. */
  const report = (act: (machine: Machine, jobId: string, body: Record<string, unknown>) => void) => ({
    POST: runnerRoute(machines, async (machine, req: JobRequest) => {
      act(machine, req.params.id, await readJson(req));
      return ok();
    }),
  });
  return {
    /**
     * Which ระบบ this machine holds a repo of (code + `owner/repo` only). Sent by
     * `devboard runner repo …` and by the runner before it connects, so neither
     * makes the machine look connected.
     */
    "/api/runner/repos": {
      GET: runnerRoute(machines, (machine) => Response.json({ repos: machines.reposOf(machine.id) }), { seen: false }),
      PUT: runnerRoute(
        machines,
        async (machine, req) => Response.json({ ...machines.declareRepos(machine.id, (await readJson(req)).repos, true), machine }),
        { seen: false },
      ),
    },
    "/api/runner/repos/:code": {
      PUT: runnerRoute(
        machines,
        async (machine, req: CodeRequest) =>
          Response.json({ repo: machines.declareRepo(machine.id, req.params.code, (await readJson(req)).repo), machine }),
        { seen: false },
      ),
      DELETE: runnerRoute(
        machines,
        (machine, req: CodeRequest) => {
          machines.forgetRepo(machine.id, req.params.code);
          return new Response(null, { status: 204 });
        },
        { seen: false },
      ),
    },
    /** Long-poll for this machine's next run; held while there is none. */
    "/api/runner/jobs/next": {
      POST: runnerRoute(machines, async (machine, req, server) => {
        server?.timeout(req, 0); // idle by design while it waits
        return Response.json({ ...(await runner.nextJob(machine, req.signal)), machine });
      }),
    },
    "/api/runner/jobs/:id/started": report(runner.reportStarted),
    "/api/runner/jobs/:id/failed": report(runner.reportFailed),
    "/api/runner/jobs/:id/ended": report(runner.reportEnded),
    /** Merged Tickets whose worktree on this machine is due for removal (ticket 20): refs only. */
    "/api/runner/cleanup": {
      GET: runnerRoute(machines, (machine) => Response.json({ refs: cleanup.dueOn(machine) })),
    },
    "/api/runner/cleanup/:ref": {
      POST: runnerRoute(machines, async (machine, req: RefRequest) => {
        cleanup.reportFrom(machine, req.params.ref, await readJson(req));
        return ok();
      }),
    },
    /**
     * "I am still here", carrying protocol and version like every runner request.
     * `devboard runner` itself no longer calls it: its long-poll (`jobs/next`) is
     * what keeps the เครื่อง connected. Kept as the plain way to be seen without
     * taking a job — the tests of เครื่อง and of runs play a runner with it.
     */
    "/api/runner/heartbeat": {
      POST: runnerRoute(machines, (machine) => Response.json({ machine, protocol: RUNNER_PROTOCOL })),
    },
    /** "Which machine does this token belong to?" — for setup and status; does not count as being connected. */
    "/api/runner/me": {
      GET: runnerRoute(machines, (machine) => Response.json({ machine, protocol: RUNNER_PROTOCOL }), { seen: false }),
    },
    // Unknown runner routes: 401 without a token, like the known ones.
    "/api/runner/*": runnerRoute(machines, () => apiNotFound()),
  };
}
