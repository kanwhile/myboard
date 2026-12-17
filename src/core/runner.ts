import type { Database } from "bun:sqlite";
import type { AgentDesk } from "./agents.ts";
import { clip, type Board } from "./board.ts";
import { BoardError, prNeedsFix, type Ticket } from "./domain.ts";
import { endedWithin, isAlive, launch, LaunchError, runOutcome, type Launched } from "./launcher.ts";
import { latestRunRow, type RunRow } from "./runs.ts";

/**
 * Board Core — "รัน" (ADR-0006): start OpenCode on a Ticket.
 *
 * This is the board's side: whether the Ticket may run, the `ticket_runs` row,
 * the Ticket's status and Activity. Making the worktree and starting and
 * watching the `opencode run` process is the launcher (launcher.ts), which
 * knows nothing of the board. The process is detached, so it outlives a board
 * restart; the board only watches for it to end, and the Agent reports its
 * work over MCP like any other.
 */

export type RunOptions = {
  /** The opencode executable; found on PATH and in the usual folders by default. */
  bin?: string;
  /** A process that fails within this long never started: the Ticket stays where it is. */
  graceMs?: number;
  /** How often to look at runs started before this board process. */
  pollMs?: number;
};

export type Runner = ReturnType<typeof createRunner>;

export function createRunner(
  db: Database,
  board: Board,
  desk: AgentDesk,
  logDir: string,
  now: () => Date = () => new Date(),
  options: RunOptions = {},
) {
  const graceMs = options.graceMs ?? 3000;
  /** ระบบ with a run being set up, before there is a row for it. */
  const starting = new Set<string>();
  let stopped = false;

  // Runs a previous board process started: no exit event for those, so look now and then.
  const adopted = new Set(liveRuns().map((r) => r.id));
  const poll = adopted.size ? setInterval(checkAdopted, options.pollMs ?? 5000) : undefined;
  checkAdopted();

  function liveRuns(): (RunRow & { ref: string; project: string })[] {
    return db
      .query(
        `SELECT r.*, t.ref, p.code AS project FROM ticket_runs r
         JOIN tickets t ON t.id = r.ticket_id JOIN projects p ON p.id = t.project_id
         WHERE r.ended_at IS NULL`,
      )
      .all() as (RunRow & { ref: string; project: string })[];
  }

  function checkAdopted() {
    for (const run of liveRuns()) {
      if (!adopted.has(run.id) || isAlive({ pid: run.pid, sessionId: run.session_id })) continue;
      adopted.delete(run.id);
      settle(run.id, run.ref, null);
    }
    if (!adopted.size) clearInterval(poll);
  }

  /**
   * Start (or resume) work on a Ticket. It must be queued and not blocked, or
   * in-progress with nothing running, or in-review with a PR to fix (then it
   * goes back to in-progress, on the PR's branch). Resolves once OpenCode is up.
   */
  async function start(ref: string): Promise<{ ticket: Ticket }> {
    const card = board.getTicket(ref);
    const project = board.getProject(card.project);
    if (card.status !== "queued" && card.status !== "in-progress" && !(card.status === "in-review" && prNeedsFix(card))) {
      throw new BoardError("conflict", `รัน ${card.ref} ไม่ได้ (สถานะ ${card.status}) — รันได้เฉพาะ Ticket ที่อยู่ในคิว กำลังทำ หรือมี PR ที่ต้องแก้`);
    }
    if (card.quotaStop) throw new BoardError("conflict", `${card.ref} หยุดเพราะโควตา — ใส่กลับเข้าคิวก่อน`);
    if (card.blocked) {
      const waiting = card.blockedBy.filter((r) => board.getTicket(r).status !== "done");
      throw new BoardError("conflict", `${card.ref} ยังถูกบล็อก — รอ ${waiting.join(", ")} เสร็จก่อน`);
    }
    if (!project.repoPath) throw new BoardError("conflict", `ยังไม่ได้ตั้ง path ของ repo ของระบบ ${project.code}`);
    const live = liveRuns().find((r) => r.project === project.code);
    if (live) throw new BoardError("conflict", `${live.ref} กำลังรันอยู่ — รันได้ทีละงานต่อระบบ`);
    if (starting.has(project.code)) throw new BoardError("conflict", `ระบบ ${project.code} กำลังเริ่มรันอยู่`);

    starting.add(project.code);
    try {
      return await run(card, project.repoPath);
    } finally {
      starting.delete(project.code);
    }
  }

  async function run(card: Ticket, repo: string): Promise<{ ticket: Ticket }> {
    const { id: ticketId } = db.query("SELECT id FROM tickets WHERE ref = ?").get(card.ref) as { id: number };
    const fix = prNeedsFix(card);
    const previous = latestRunRow(db, ticketId);
    let proc: Launched;
    try {
      proc = await launch(
        {
          ref: card.ref,
          title: card.title,
          branch: card.branch || null,
          pr: fix ? card.pr : null,
          previous: previous && { worktree: previous.worktree, sessionId: previous.session_id },
        },
        repo,
        { logDir, bin: options.bin, now },
      );
    } catch (err) {
      if (err instanceof LaunchError) throw new BoardError("conflict", err.message);
      throw err;
    }
    const { branch, worktree } = proc;

    const runId = Number(
      db
        .query(
          "INSERT INTO ticket_runs (ticket_id, session_id, worktree, log_path, pid, started_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(ticketId, proc.sessionId, worktree, proc.logPath, proc.pid, now().toISOString()).lastInsertRowid,
    );

    const early = await endedWithin(proc, graceMs);
    if (early !== null && early !== 0) {
      const note = finish(runId, early);
      changed(card.ref);
      throw new BoardError("conflict", `เริ่มรัน ${card.ref} ไม่สำเร็จ: ${note}`);
    }

    desk.recordActivity({ project: card.project, text: `รัน ${card.ref} ด้วย OpenCode` });
    // The Agent may have moved it already.
    const current = board.getTicket(card.ref);
    const step = !current.step ? "worktree" : fix && current.step === card.step ? "code" : null;
    board.recordTicketWork(card.ref, { branch, worktree, ...(step ? { step } : {}) });
    if (current.status === "queued" || (current.status === "in-review" && prNeedsFix(current))) {
      board.updateTicket(card.ref, { status: "in-progress", ...(current.by ? {} : { by: "opencode" }) }, "owner");
    }
    void proc.exited.then((code) => settle(runId, card.ref, code));
    return { ticket: board.getTicket(card.ref) };
  }

  /** The process is gone: keep how it ended, and tell the owner if the Ticket is not finished. */
  function settle(runId: number, ref: string, exitCode: number | null) {
    if (stopped) return; // the database may be closed; the next board process picks it up
    try {
      finish(runId, exitCode);
      const card = board.getTicket(ref);
      const unfinished = card.status === "in-progress" && !card.quotaStop;
      desk.recordActivity({
        project: card.project,
        text: unfinished ? `OpenCode หยุดทำ ${ref} กลางทาง: ${clip(card.run?.note || "ไม่ทราบเหตุผล")}` : `OpenCode จบการรัน ${ref}`,
      });
      changed(ref, unfinished ? `${ref} หยุดกลางทาง` : undefined);
    } catch (err) {
      console.error("run: could not record the end", err);
    }
  }

  /** `exitCode` null = unknown (the process outlived the board that started it): the log decides. */
  function finish(runId: number, exitCode: number | null): string {
    const { log_path } = db.query("SELECT log_path FROM ticket_runs WHERE id = ?").get(runId) as { log_path: string };
    const { failed, note } = runOutcome(log_path, exitCode);
    db.query("UPDATE ticket_runs SET ended_at = ?, failed = ?, note = ? WHERE id = ?").run(
      now().toISOString(),
      failed ? 1 : 0,
      note,
      runId,
    );
    return note;
  }

  function changed(ref: string, toast?: string) {
    const ticket = board.getTicket(ref);
    board.changes.publish({ type: "ticket.updated", project: ticket.project, data: ticket, toast });
  }

  /** Board shutdown: runs keep going, this process just stops watching. */
  function stop() {
    stopped = true;
    clearInterval(poll);
  }

  return { start, stop };
}
