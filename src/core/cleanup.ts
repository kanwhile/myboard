import type { Database } from "bun:sqlite";
import type { AgentDesk } from "./agents.ts";
import type { Board } from "./board.ts";
import { BoardError, clip, uatChangesOf, type Ticket } from "./domain.ts";
import type { Machine } from "./machine-domain.ts";
import type { RunCleanup } from "./runs.ts";
import { isBranchName, type CleanupReport } from "./runner-protocol.ts";
import { removeWorktree, type Cleanup } from "./worktree-cleanup.ts";

/**
 * Board Core — a Ticket whose PR was merged gives up its worktrees (ticket 20).
 *
 * When a Ticket's PR is MERGED, whatever its status (`on-staging` included:
 * staging-uat 02), and none of its runs is still going, each worktree the
 * merged PR's runs used is removed by whoever holds it:
 * the board itself for runs on the server machine (worktree-cleanup.ts), a
 * machine's runner for runs on that machine — it asks which Tickets are due
 * and reports back; the board sends it refs only, never a path (ADR-0007).
 *
 * What became of it is kept per run (`ticket_runs.cleanup`) and said in
 * Activity, with the reason and the path when the worktree was left alone.
 * A worktree left alone is not tried again: the owner deals with it.
 *
 * After UAT on staging asked for changes the Ticket is back in progress with
 * that PR still MERGED; a run begun since is the fix round, on a new branch and
 * worktree for a new PR (ADR-0008) — not the merged PR's, so it stays until
 * that new PR is merged in turn.
 */

export type WorktreeCleanup = ReturnType<typeof createCleanup>;

const merged = (t: Ticket) => t.pr?.state === "MERGED";

/** When the open UAT fix round began: runs started then or later are its, not the merged PR's. Null = none open. */
const fixRoundSince = (t: Ticket): string | null => uatChangesOf(t)?.at ?? null;

/** A run that started at `startedAt` worked on the Ticket's merged PR. */
const ofMergedPr = (t: Ticket, startedAt: string) => {
  const since = fixRoundSince(t);
  return since === null || startedAt < since;
};

export function createCleanup(db: Database, board: Board, desk: AgentDesk) {
  let stopped = false;
  /** Tickets being cleaned on the server machine right now. */
  const busy = new Set<string>();
  const inflight = new Set<Promise<void>>();

  // A Ticket closing as merged, and a run of a merged Ticket ending, both publish the Ticket.
  const unsubscribe = board.changes.subscribe((change) => {
    if (change.type !== "ticket.updated" || !merged(change.data as Ticket)) return;
    const { ref } = change.data as Ticket;
    queueMicrotask(() => track(cleanServer(ref)));
  });
  function track(work: Promise<void>) {
    inflight.add(work);
    void work.finally(() => inflight.delete(work));
  }

  const ticketId = (ref: string) => (db.query("SELECT id FROM tickets WHERE ref = ?").get(ref) as { id: number }).id;

  /** Remove the server machine's worktrees of a merged Ticket, unless a run of it is still going there. */
  async function cleanServer(ref: string) {
    if (stopped || busy.has(ref)) return;
    busy.add(ref);
    try {
      const card = board.getTicket(ref);
      if (!merged(card)) return;
      const id = ticketId(ref);
      if (running(id)) return;
      const rows = (
        db
          .query("SELECT id, worktree, started_at FROM ticket_runs WHERE ticket_id = ? AND machine_id IS NULL AND cleanup = ''")
          .all(id) as { id: number; worktree: string; started_at: string }[]
      ).filter((r) => ofMergedPr(card, r.started_at));
      // A worktree the fix round uses again is its, whatever an earlier run did there.
      const fixing = new Set(
        (db.query("SELECT worktree, started_at FROM ticket_runs WHERE ticket_id = ? AND machine_id IS NULL").all(id) as { worktree: string; started_at: string }[])
          .filter((r) => !ofMergedPr(card, r.started_at))
          .map((r) => r.worktree),
      );
      const repo = board.getProject(card.project).repoPath;
      for (const worktree of new Set(rows.map((r) => r.worktree))) {
        if (fixing.has(worktree)) continue;
        // Moved back and run again meanwhile: leave it to that run.
        if (!merged(board.getTicket(ref)) || running(id)) return;
        const result: Cleanup = repo ? await removeWorktree(repo, worktree) : { outcome: "kept", reason: "ระบบนี้ไม่มี path ของ repo ในเครื่อง server แล้ว" };
        if (stopped) return; // the database may be closed; the next board process tries again
        // Only the runs read above: a run started since keeps its own row.
        const ids = rows.filter((r) => r.worktree === worktree).map((r) => r.id);
        db.query(`UPDATE ticket_runs SET cleanup = ? WHERE id IN (${ids.map(() => "?").join(", ")})`).run(cleanupColumn(result), ...ids);
        announce(card, null, worktree, result);
      }
    } catch (err) {
      if (!stopped) console.error(`cleanup: could not clean up the worktree of ${ref}`, err);
    } finally {
      busy.delete(ref);
    }
  }

  /** Tickets whose worktree this machine's runner should remove now. Refs only. */
  function dueOn(machine: Machine): string[] {
    const rows = db
      .query(
        `SELECT DISTINCT t.ref FROM ticket_runs r JOIN tickets t ON t.id = r.ticket_id
         WHERE r.machine_id = ? AND r.cleanup = ''
           AND NOT EXISTS (SELECT 1 FROM ticket_runs l WHERE l.ticket_id = r.ticket_id AND l.ended_at IS NULL)
         ORDER BY t.ref`,
      )
      .all(machine.id) as { ref: string }[];
    // The runner removes the worktree of its latest run of the Ticket: due only when that run was the merged PR's.
    return rows
      .map((r) => r.ref)
      .filter((ref) => {
        const card = board.getTicket(ref);
        const latest = latestOn(ticketId(ref), machine.id);
        return merged(card) && latest !== null && ofMergedPr(card, latest.started_at);
      });
  }

  const latestOn = (ticketId: number, machineId: number) =>
    db
      .query("SELECT worktree, started_at FROM ticket_runs WHERE ticket_id = ? AND machine_id = ? ORDER BY id DESC LIMIT 1")
      .get(ticketId, machineId) as { worktree: string; started_at: string } | null;

  /** A run of the Ticket has not ended, on any machine: nothing of it is removed yet. */
  const running = (ticketId: number) => db.query("SELECT 1 FROM ticket_runs WHERE ticket_id = ? AND ended_at IS NULL").get(ticketId) !== null;

  /** The runner says what became of its worktree of the Ticket. Saying it twice changes nothing. */
  function reportFrom(machine: Machine, ref: string, input: Record<string, unknown>) {
    const card = board.getTicket(ref);
    const report = checkReport(input);
    const id = ticketId(card.ref);
    const latest = latestOn(id, machine.id);
    if (!latest) throw new BoardError("not-found", `เครื่อง ${machine.name} ไม่เคยรัน ${card.ref}`);
    if (!merged(card)) throw new BoardError("conflict", `${card.ref} ยังไม่มี PR ที่ merge แล้ว — ยังไม่ต้องลบ worktree`);
    if (running(id)) throw new BoardError("conflict", `${card.ref} มีการรันที่ยังไม่จบ — ยังไม่ต้องลบ worktree`);
    if (!ofMergedPr(card, latest.started_at)) {
      throw new BoardError("conflict", `worktree ของ ${card.ref} บนเครื่อง ${machine.name} เป็นของรอบแก้หลัง UAT — ยังไม่ต้องลบ`);
    }
    const changed = db
      .query("UPDATE ticket_runs SET cleanup = ? WHERE ticket_id = ? AND machine_id = ? AND cleanup = '' AND ended_at IS NOT NULL")
      .run(report.outcome === "none" ? "none" : cleanupColumn(report), id, machine.id).changes;
    if (changed && report.outcome !== "none") announce(card, machine, latest.worktree, report);
  }

  /** Activity for what was done (a worktree already gone says nothing), and the Ticket shows it. */
  function announce(card: Ticket, machine: Machine | null, worktree: string, result: Cleanup) {
    const where = machine ? ` บนเครื่อง ${machine.name}` : "";
    if (result.outcome === "removed") {
      desk.recordActivity({
        project: card.project,
        text: `ลบ worktree ของ ${card.ref} แล้ว${where} — ${worktree}${result.branch ? ` และ branch ${result.branch}` : ""}`,
      });
    } else if (result.outcome === "kept") {
      desk.recordActivity({ project: card.project, text: `ไม่ได้ลบ worktree ของ ${card.ref}${where}: ${result.reason} — ลบเองได้ที่ ${worktree}` });
    }
    const ticket = board.getTicket(card.ref);
    board.changes.publish({ type: "ticket.updated", project: ticket.project, data: ticket });
  }

  /** Board shutdown: nothing more is written; waits for a removal under way. */
  async function stop() {
    stopped = true;
    unsubscribe();
    await Promise.all(inflight);
  }

  // What a board that was down missed.
  for (const { ref } of db
    .query(
      `SELECT DISTINCT t.ref FROM ticket_runs r JOIN tickets t ON t.id = r.ticket_id
       WHERE r.machine_id IS NULL AND r.cleanup = ''`,
    )
    .all() as { ref: string }[]) {
    track(cleanServer(ref));
  }

  return { dueOn, reportFrom, stop };
}

/** A gone worktree counts as removed: there is nothing left to open the session in. */
const cleanupColumn = (result: Cleanup): RunCleanup => (result.outcome === "kept" ? "kept" : "removed");

function checkReport(input: Record<string, unknown>): CleanupReport {
  switch (input.outcome) {
    case "removed": {
      const branch = input.branch ?? null;
      if (branch !== null && !isBranchName(branch)) throw new BoardError("invalid", "ชื่อ branch ไม่ถูกต้อง");
      return { outcome: "removed", branch };
    }
    case "kept": {
      const reason = typeof input.reason === "string" && input.reason.trim() ? clip(input.reason.trim(), 300) : "ไม่ทราบเหตุผล";
      return { outcome: "kept", reason };
    }
    case "gone":
    case "none":
      return { outcome: input.outcome };
    default:
      throw new BoardError("invalid", "outcome ต้องเป็น removed · gone · kept · none");
  }
}
