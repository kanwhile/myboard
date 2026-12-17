/**
 * The contract between the board and a ตัวรันประจำเครื่อง (`devboard runner`, ADR-0007).
 * Shared by both sides; keep it free of runtime dependencies.
 *
 * Every request to `/api/runner/*` carries
 *   Authorization: Bearer <machine token>
 *   X-Devboard-Runner-Protocol: <RUNNER_PROTOCOL>
 *   X-Devboard-Runner-Version: <devboard version of the runner>
 * and the board answers, in this order:
 *   401 { error: { kind: "unauthorized" } }                 token missing, wrong, or its เครื่อง was removed
 *   426 { error: { kind: "protocol-mismatch", protocol } }  the runner speaks another protocol → `devboard update`
 *   otherwise the route's own answer — and the เครื่อง counts as seen now
 *   (except GET /api/runner/me, which a CLI asks without a runner running).
 *
 * Bump RUNNER_PROTOCOL whenever a runner built before the change could not
 * work with a board built after it (or the other way round).
 */
export const RUNNER_PROTOCOL = 2;

/**
 * Runs (protocol 2). The runner asks; the board never calls a machine.
 *
 *   PUT  /api/runner/repos            { repos: [{ code, repo }] }   the machine's whole list (on connect)
 *   PUT  /api/runner/repos/:code      { repo }                      one ระบบ; DELETE takes it away
 *   POST /api/runner/jobs/next        long-poll → { job: RunnerJob | null }; a hanging poll keeps the เครื่อง connected
 *   POST /api/runner/jobs/:id/started { sessionId, worktree, branch }   OpenCode is up
 *   POST /api/runner/jobs/:id/failed  { reason }                        it could not start
 *   POST /api/runner/jobs/:id/ended   { failed, note }                  the run is over (note ≤ 1000 chars)
 *
 * A report is accepted only from the เครื่อง the job went to. 404 on `started`
 * means the board gave up on the job (it waits 60 s): stop what was started.
 */

/**
 * A job is data, never a command or a path: the runner finds the repo in its
 * own config, and builds the worktree and the prompt with its own code.
 */
export type RunnerJob = {
  /** Reports about this job and the run it becomes go under this id. */
  id: string;
  /** Code of the ระบบ; the runner looks its repo up locally. */
  project: string;
  ref: string;
  title: string;
  /** The Ticket's recorded branch; only meaningful with `pr`. */
  branch: string | null;
  /** The PR this run repairs, or null. */
  pr: { number: number; state: string; url: string } | null;
  /** Session of the Ticket's latest run on this same machine, to continue it; the runner knows the worktree. */
  previousSessionId: string | null;
};

/** How long the board holds a poll with no job. */
export const POLL_HOLD_MS = 25_000;

/** How long "รัน" waits for the machine to say the run started. */
export const START_TIMEOUT_MS = 60_000;

export const RUNNER_PROTOCOL_HEADER = "x-devboard-runner-protocol";
export const RUNNER_VERSION_HEADER = "x-devboard-runner-version";

/** Machine tokens start with this (Agent tokens start with `dvb_`). */
export const MACHINE_TOKEN_PREFIX = "dvm_";

/** A เครื่อง not seen for longer than this is "ไม่ได้ต่อ". */
export const OFFLINE_AFTER_MS = 60_000;

/** How often an idle runner says it is still there — well under OFFLINE_AFTER_MS. */
export const HEARTBEAT_MS = 15_000;

/** Error kind of a 426 answer. */
export const PROTOCOL_MISMATCH = "protocol-mismatch";
