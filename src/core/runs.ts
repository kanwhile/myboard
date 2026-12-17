import type { Database } from "bun:sqlite";
import type { TicketRun } from "./domain.ts";

/** Stored runs of Tickets ("รัน"); deciding on them is runner.ts, starting and watching the process is launcher.ts. */

export type RunRow = {
  id: number;
  ticket_id: number;
  session_id: string;
  worktree: string;
  log_path: string;
  pid: number;
  started_at: string;
  ended_at: string | null;
  failed: number;
  note: string;
};

export function latestRunRow(db: Database, ticketId: number): RunRow | null {
  return db.query("SELECT * FROM ticket_runs WHERE ticket_id = ? ORDER BY id DESC LIMIT 1").get(ticketId) as RunRow | null;
}

export function latestRunOf(db: Database, ticketId: number): TicketRun | null {
  const row = latestRunRow(db, ticketId);
  if (!row) return null;
  return {
    state: row.ended_at === null ? "running" : row.failed ? "failed" : "ended",
    sessionId: row.session_id,
    worktree: row.worktree,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    note: row.note,
    command: `cd '${row.worktree.replaceAll("'", `'\\''`)}' && opencode --session ${row.session_id}`,
  };
}
