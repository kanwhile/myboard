/**
 * The contract between the board and a ตัวรันประจำเครื่อง (`devboard runner`, ADR-0007).
 * Shared by both sides (Board Core and `src/runner/`); keep it free of runtime dependencies.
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
export const RUNNER_PROTOCOL = 4;

/**
 * Runs (since protocol 2). The runner asks; the board never calls a machine.
 *
 *   PUT  /api/runner/repos            { repos: [{ code, repo }] }   the machine's whole list (on connect)
 *   PUT  /api/runner/repos/:code      { repo }                      one ระบบ; DELETE takes it away
 *   POST /api/runner/jobs/next        long-poll → { job: RunnerJob | null }; a hanging poll keeps the เครื่อง connected
 *   POST /api/runner/jobs/:id/started { sessionId, worktree, branch }   OpenCode is up
 *   POST /api/runner/jobs/:id/failed  { reason }                        it could not start
 *   POST /api/runner/jobs/:id/ended   { failed, note }                  the run is over (note ≤ 1000 chars)
 *
 * A report is accepted only from the เครื่อง the job went to.
 *
 * Answers to a report (protocol 3) — the runner keeps its record of the run
 * until the board has answered about that run:
 *   200  the board has it (also when said twice)
 *   4xx  the board's "no": 404 it is not (or no longer) waiting for that job or
 *        run — on `started`, it gave up (it waits 60 s): stop what was started;
 *        403 the job is another machine's; 400 a field is not acceptable
 *        (`branch` and `sessionId` must pass the checks below); 409 `ended`
 *        before `started`. Final: the runner clears its record.
 *   5xx  (503 `unavailable` while the board shuts down), no answer, 401, 426:
 *        nothing is known about the report — say it again later. A `started`
 *        may have been taken, so OpenCode goes on meanwhile.
 * Protocol 2 runners took a 5xx for a final answer and dropped the run.
 */

/**
 * Worktrees of merged Tickets (since protocol 4, ticket 20). The runner asks
 * now and then; the board answers with refs only, never a path.
 *
 *   GET  /api/runner/cleanup          → { refs: string[] }  Tickets done with their PR merged whose
 *                                      runs on this machine left a worktree to deal with (none still running)
 *   POST /api/runner/cleanup/:ref     CleanupReport          what became of this machine's worktree of it
 *
 * The runner finds the worktree in its own record of the Ticket (`runner-runs.json`)
 * and removes it with the same code the board uses. 200 = kept (also when said
 * twice) · 4xx = the board will not have it (404 this machine never ran it, 409
 * not merged, 400 a bad field): nothing more to say · 5xx / no answer: the next
 * round asks again, and a worktree removed meanwhile is reported as `gone`.
 */
export type CleanupReport =
  | { outcome: "removed"; branch: string | null }
  /** It was not there any more. */
  | { outcome: "gone" }
  | { outcome: "kept"; reason: string }
  /** This machine has no record of the Ticket's worktree. */
  | { outcome: "none" };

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

/**
 * A branch name either side will take from the other: it ends up as an argument
 * of git commands and inside a prompt on whichever machine runs the Ticket next.
 * So: starts with a letter or digit (never an option), only `A-Z a-z 0-9 . _ / -`,
 * no `..`, at most 200 characters.
 */
export function isBranchName(value: unknown): value is string {
  return typeof value === "string" && value.length <= 200 && /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(value) && !value.includes("..");
}

/** An OpenCode session id either side will take from the other (it goes into a command line). */
export function isSessionId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 200 && /^ses_[A-Za-z0-9]+$/.test(value);
}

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

/** Error kind of a 426 answer. */
export const PROTOCOL_MISMATCH = "protocol-mismatch";
