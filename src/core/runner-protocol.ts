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
export const RUNNER_PROTOCOL = 7;

/**
 * Runs (since protocol 2). The runner asks; the board never calls a machine.
 *
 *   PUT  /api/runner/repos            { repos: [{ code, repo }] }   the machine's whole list (on connect)
 *   PUT  /api/runner/repos/:code      { repo }                      one ระบบ; DELETE takes it away
 *   POST /api/runner/jobs/next        long-poll → { job: RunnerJob | null, stop: string[] }; a hanging poll keeps the เครื่อง connected
 *   POST /api/runner/jobs/:id/started { sessionId, worktree, branch }   OpenCode is up
 *   POST /api/runner/jobs/:id/failed  { reason }                        it could not start
 *   POST /api/runner/jobs/:id/ended   { failed, note, log?, stopped? }  the run is over (note ≤ 1000 chars;
 *                                                                        log = the end of OpenCode's log as lines to read, since protocol 5)
 *
 * `log` is what `readableLog` makes of OpenCode's `--format json` log, one line
 * each, at most MAX_LOG_TAIL UTF-8 bytes and cut at a line start (`lastLines`).
 * The runner replaces its own repo and worktree paths and its HOME in `log` and
 * `note` before it sends them (`<repo>`, `<worktree>`, `~`): the board never
 * holds a path of another machine's repo.
 *
 * A report is accepted only from the เครื่อง the job went to.
 *
 * Stopping a run (protocol 5): `stop` lists the jobs of this machine whose run
 * the owner asked to stop and that have not ended. The runner stops OpenCode of
 * each one it is running and reports `ended` with `stopped: true`; the board
 * records the run as stopped by the owner. A run whose OpenCode had ended on
 * its own is reported without `stopped` and keeps how it really ended. A new stop is answered at once (a waiting poll is
 * released); after that it comes with every answer until the run has ended, so
 * the runner must take hearing it again as harmless. Runners before protocol 5 did not
 * read `stop`: the board would wait for a stop that never happens.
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
 *
 * Protocol 6: a job's `pr` may be MERGED — UAT on staging asked for changes, and the
 * runner starts `<branch>-uat<n>` from origin's main (or goes on with the round its
 * previous session began). A runner before protocol 6 would have pushed to the merged PR.
 *
 * Protocol 7: the board names the fix round's branch (`<branch>-uat<n>`, recorded on the
 * Ticket when the owner asks for changes) in `branch`, with `pr` MERGED before the round's
 * PR is linked and with `pr` null after — the runner works on that branch either way, in the
 * worktree that holds it or a new one (from the branch, else from origin's main). A protocol 6
 * runner would number the round itself (a second `-uat` branch after a failed start) and,
 * once the new PR was linked, go back to `task/<ref>`.
 */

/**
 * Worktrees of merged Tickets (since protocol 4, ticket 20). The runner asks
 * now and then; the board answers with refs only, never a path.
 *
 *   GET  /api/runner/cleanup          → { refs: string[] }  Tickets with their PR merged, whatever their
 *                                      status (`on-staging` too, staging-uat 02), whose runs on this machine
 *                                      left a worktree to deal with (none still running) — and whose latest
 *                                      run here was the merged PR's, not a fix round after UAT (409 if told)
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
  /** The branch to work on: the PR's to fix, or a fix round's after UAT (protocol 7); null = `task/<ref>`. */
  branch: string | null;
  /** The PR this run repairs, or null. MERGED = a new PR after UAT on staging asked for changes (protocol 6). */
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

/** How much of the end of OpenCode's log a runner sends with `ended`, and the board keeps, in UTF-8 bytes. */
export const MAX_LOG_TAIL = 32 * 1024;

/**
 * The end of `text` that fits in `maxBytes` UTF-8 bytes, starting at a line
 * start: no half line (or half character) is left at the top. Both sides cut
 * a log with it: the runner before it sends, the board before it keeps.
 */
export function lastLines(text: string, maxBytes: number): string {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= maxBytes) return text;
  const tail = new TextDecoder().decode(bytes.subarray(bytes.length - maxBytes));
  const start = tail.indexOf("\n");
  return start === -1 ? "" : tail.slice(start + 1);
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
