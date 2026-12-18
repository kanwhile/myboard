import type { Database } from "bun:sqlite";
import type { TicketRun } from "./domain.ts";
import { SERVER_MACHINE, seenWithin } from "./machine-domain.ts";

/** Stored runs of Tickets ("รัน"); deciding on them is runner.ts, starting and watching the process is launcher.ts. */

export type RunRow = {
  id: number;
  ticket_id: number;
  session_id: string;
  worktree: string;
  /** NULL for a run on another machine: its log and process are there. */
  log_path: string | null;
  pid: number | null;
  started_at: string;
  ended_at: string | null;
  failed: number;
  note: string;
  /** NULL = the server machine. */
  machine_id: number | null;
  /** The id a machine's runner reports under; NULL for the server's own runs. */
  job_id: string | null;
  cleanup: RunCleanup;
  /** When the owner asked to stop it; NULL = nobody did. */
  stop_requested_at: string | null;
  /** The end of OpenCode's log as lines to read (its paths hidden), sent by a เครื่อง's runner with the end of the run. NULL on the server (its log file is here). */
  log_tail: string | null;
};

/**
 * What became of a run's worktree after the PR was merged (ticket 20): '' not
 * decided yet · removed (or found gone) · kept for the owner (Activity says why) ·
 * none (its machine has no record of it).
 */
export type RunCleanup = "" | "removed" | "kept" | "none";

export function latestRunRow(db: Database, ticketId: number): RunRow | null {
  return db.query("SELECT * FROM ticket_runs WHERE ticket_id = ? ORDER BY id DESC LIMIT 1").get(ticketId) as RunRow | null;
}

/** The Ticket's latest run on one machine (`null` = the server): a session lives where it ran. */
export function latestRunOn(db: Database, ticketId: number, machineId: number | null): RunRow | null {
  return db
    .query("SELECT * FROM ticket_runs WHERE ticket_id = ? AND machine_id IS ? ORDER BY id DESC LIMIT 1")
    .get(ticketId, machineId) as RunRow | null;
}

/**
 * The Ticket's latest run as the API shows it. A run on another เครื่อง that has
 * not ended is `lost` while that machine is not connected (`offlineAfterMs` as
 * in machines.ts): only its runner can say how it is doing.
 */
export function latestRunOf(db: Database, ticketId: number, now: Date, offlineAfterMs: number): TicketRun | null {
  const row = latestRunRow(db, ticketId);
  if (!row) return null;
  const machine =
    row.machine_id === null
      ? null
      : (db.query("SELECT name, last_seen_at FROM machines WHERE id = ?").get(row.machine_id) as {
          name: string;
          last_seen_at: string | null;
        } | null);
  const lost = row.ended_at === null && machine !== null && !seenWithin(machine.last_seen_at, now, offlineAfterMs);
  const worktreeRemoved = row.cleanup === "removed";
  return {
    state: row.ended_at !== null ? (row.failed ? "failed" : "ended") : lost ? "lost" : "running",
    sessionId: row.session_id,
    worktree: row.worktree,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    lostSince: lost ? (machine!.last_seen_at ?? row.started_at) : null,
    note: row.note,
    worktreeRemoved,
    command: worktreeRemoved ? "" : `cd '${row.worktree.replaceAll("'", `'\\''`)}' && opencode --session ${row.session_id}`,
    machine: machine?.name ?? SERVER_MACHINE,
    stopRequestedAt: row.stop_requested_at,
  };
}
