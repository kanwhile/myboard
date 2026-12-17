import type { Database } from "bun:sqlite";
import type { TicketRun } from "./domain.ts";
import { SERVER_MACHINE } from "./machine-domain.ts";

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
};

export function latestRunRow(db: Database, ticketId: number): RunRow | null {
  return db.query("SELECT * FROM ticket_runs WHERE ticket_id = ? ORDER BY id DESC LIMIT 1").get(ticketId) as RunRow | null;
}

/** The Ticket's latest run on one machine (`null` = the server): a session lives where it ran. */
export function latestRunOn(db: Database, ticketId: number, machineId: number | null): RunRow | null {
  return db
    .query("SELECT * FROM ticket_runs WHERE ticket_id = ? AND machine_id IS ? ORDER BY id DESC LIMIT 1")
    .get(ticketId, machineId) as RunRow | null;
}

export function latestRunOf(db: Database, ticketId: number): TicketRun | null {
  const row = latestRunRow(db, ticketId);
  if (!row) return null;
  const machine =
    row.machine_id === null
      ? null
      : (db.query("SELECT name FROM machines WHERE id = ?").get(row.machine_id) as { name: string } | null);
  return {
    state: row.ended_at === null ? "running" : row.failed ? "failed" : "ended",
    sessionId: row.session_id,
    worktree: row.worktree,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    note: row.note,
    command: `cd '${row.worktree.replaceAll("'", `'\\''`)}' && opencode --session ${row.session_id}`,
    machine: machine?.name ?? SERVER_MACHINE,
  };
}
