import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Paths } from "../cli/paths.ts";

/**
 * What a ตัวรันประจำเครื่อง remembers about runs on this machine (it has no
 * database): one record per Ticket, in `runner-runs.json` in the data folder (not `runner-state.json`, which a stopping runner deletes).
 *
 * `last`    the Ticket's latest run here. The board only names a session to
 *           continue; the worktree it lives in comes from this record, never
 *           from the board.
 * `pending` a run that has not been reported as ended yet — what a restarted
 *           runner needs to pick it up again (pid, log, what is left to say).
 *
 * The file is made the first time a run starts, 0600 like the logs.
 */
export type RunRecord = {
  /** Origin of the board the run belongs to; a record for another board is ignored. */
  board: string;
  ref: string;
  project: string;
  last: { sessionId: string; worktree: string; branch: string };
  pending: PendingRun | null;
};

export type PendingRun = {
  /** The id the board knows the run by. */
  jobId: string;
  pid: number;
  logPath: string;
  startedAt: string;
  /** The board accepted "started": it now waits for "ended". */
  accepted: boolean;
  /** How it ended, once known and until the board has been told. */
  outcome: { failed: boolean; note: string } | null;
  /** This runner stopped OpenCode because the board said so; absent = it did not. */
  stopped?: boolean;
};

type StateFile = { version: 1; runs: Record<string, RunRecord> };

export const stateFile = (paths: Paths) => join(paths.dataDir, "runner-runs.json");
/** Where this machine keeps the logs of its runs. */
export const runLogDir = (paths: Paths) => join(paths.dataDir, "runs");

function read(paths: Paths): StateFile {
  const file = stateFile(paths);
  if (existsSync(file)) {
    try {
      const value = JSON.parse(readFileSync(file, "utf8"));
      if (value?.version === 1 && value.runs && typeof value.runs === "object") return value as StateFile;
    } catch {
      // unreadable: start over; the worst case is a fresh session
    }
  }
  return { version: 1, runs: {} };
}

function write(paths: Paths, state: StateFile) {
  const file = stateFile(paths);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

/** The Ticket's record for this board, or null. */
export function runRecord(paths: Paths, board: string, ref: string): RunRecord | null {
  const record = read(paths).runs[ref];
  return record && record.board === board ? record : null;
}

/** Every record of this board with a run still to report (for a restarted runner). */
export function recordsWithPendingRun(paths: Paths, board: string): RunRecord[] {
  return Object.values(read(paths).runs).filter((r) => r.board === board && r.pending);
}

export function saveRunRecord(paths: Paths, record: RunRecord) {
  const state = read(paths);
  state.runs[record.ref] = record;
  write(paths, state);
}

/** Drop the Ticket's record (its worktree is gone: no session to continue there). */
export function forgetRunRecord(paths: Paths, board: string, ref: string) {
  const state = read(paths);
  if (state.runs[ref]?.board !== board) return;
  delete state.runs[ref];
  write(paths, state);
}

/** Change the pending part of a Ticket's record, if it is still about this job. */
export function updatePending(paths: Paths, ref: string, jobId: string, change: Partial<PendingRun> | null) {
  const state = read(paths);
  const record = state.runs[ref];
  if (!record?.pending || record.pending.jobId !== jobId) return;
  record.pending = change === null ? null : { ...record.pending, ...change };
  write(paths, state);
}
