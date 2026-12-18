import type { Database } from "bun:sqlite";
import type { AgentDesk } from "./agents.ts";
import { clip, type Board } from "./board.ts";
import { BoardError, prNeedsFix, type RunLog, type Ticket } from "./domain.ts";
import { endedWithin, isAlive, launch, LaunchError, logTail, readableLog, runOutcome, START_GRACE_MS, stopProcess, WATCH_POLL_MS, type Launched } from "./launcher.ts";
import { SERVER_MACHINE, type Machine, type RunPlacement, type RunTarget } from "./machine-domain.ts";
import type { Machines } from "./machines.ts";
import { latestRunOn, latestRunRow, type RunRow } from "./runs.ts";
import { isBranchName, isSessionId, lastLines, MAX_LOG_TAIL, POLL_HOLD_MS, START_TIMEOUT_MS, type RunnerJob } from "./runner-protocol.ts";

/**
 * Board Core — "รัน" (ADR-0006, ADR-0007): start OpenCode on a Ticket.
 *
 * This is the board's side: whether the Ticket may run and on which machine,
 * the `ticket_runs` row, the Ticket's status and Activity. Making the worktree
 * and starting and watching the `opencode run` process is the launcher
 * (launcher.ts), which knows nothing of the board.
 *
 * On the server machine the board calls the launcher itself; the process is
 * detached, outlives a board restart, and the board watches for it to end.
 * On another เครื่อง the board only hands a job (data) to that machine's runner
 * when it asks, and believes what that runner reports: it has no pid and no
 * log there, and never a path of that machine's repo.
 */

export type RunOptions = {
  /** The opencode executable; found on PATH and in the usual folders by default. */
  bin?: string;
  /** A process that fails within this long never started: the Ticket stays where it is. */
  graceMs?: number;
  /** How often to look at runs started before this board process. */
  pollMs?: number;
  /** How long to wait for another machine to say the run started (tests). */
  startTimeoutMs?: number;
  /** How long a runner's poll is held when there is no job (tests). */
  holdMs?: number;
};

export type Runner = ReturnType<typeof createRunner>;


type LiveRun = RunRow & { ref: string; project: string };

/** A job on its way to another machine; it lives only in memory, while the "รัน" request waits. */
type Pending = {
  job: RunnerJob;
  machine: Machine;
  card: Ticket;
  /** A new round of fixes after UAT: a new branch and worktree, no earlier session. */
  fresh: boolean;
  /** The runner has it: its report decides. Until then a poll may take it. */
  taken: boolean;
  timer: ReturnType<typeof setTimeout>;
  resolve(result: { ticket: Ticket }): void;
  reject(err: Error): void;
};

/** A runner's poll that found no job yet. */
type Waiter = { give(job: RunnerJob | null, alive?: boolean): void };

/**
 * How a run ended; `log` = the end of OpenCode's log, when a เครื่อง sent it.
 * `stopped` = it ended because the owner stopped it, not on its own.
 */
type Outcome = { failed: boolean; note: string; log?: string; stopped?: boolean };

/** The note of a run the owner stopped, whatever the process said as it went. */
export const STOPPED_NOTE = "เจ้าของหยุดการรัน";

export function createRunner(
  db: Database,
  board: Board,
  desk: AgentDesk,
  machines: Machines,
  logDir: string,
  now: () => Date = () => new Date(),
  options: RunOptions = {},
) {
  const graceMs = options.graceMs ?? START_GRACE_MS;
  const startTimeoutMs = options.startTimeoutMs ?? START_TIMEOUT_MS;
  const holdMs = options.holdMs ?? POLL_HOLD_MS;
  /** ระบบ with a run being set up, before there is a row for it → the Ticket it is for. */
  const starting = new Map<string, string>();
  const pending = new Map<string, Pending>();
  const waiters = new Map<number, Waiter>();
  /** Jobs whose stop a runner has been sent at least once (this board process). */
  const toldToStop = new Set<string>();
  /**
   * Job id → machine id of runs the board closed itself, for a stop their
   * machine was not connected to hear: its runner still hears the stop when it
   * is back, until it reports the end. Kept in this board process only.
   */
  const stopWhenBack = new Map<string, number>();
  let stopped = false;

  // Runs a previous board process started on this machine: no exit event for those, so look
  // now and then. Runs on other machines are not ours to watch: their runner reports the end.
  // Whether its เครื่อง is connected is part of how a run shows (`lost`), and a
  // removed เครื่อง will never report again: follow what happens to machines.
  const unsubscribe = board.changes.subscribe((change) => {
    if (change.type !== "machine.changed" && change.type !== "machine.removed") return;
    // After this change has reached everyone: what follows from it is published later, not in the middle of it.
    queueMicrotask(() => {
      if (stopped) return;
      if (change.type === "machine.removed") return machineRemoved(change.data as { id: number; name: string });
      const machine = change.data as Machine;
      for (const run of liveRuns()) {
        if (run.machine_id !== machine.id) continue;
        if (!machine.connected && run.stop_requested_at !== null) closeStopAwayQuietly(run, machine.name);
        else changed(run.ref);
      }
    });
  });

  // A stop asked before a restart, of a machine that is not connected now.
  for (const run of liveRuns()) {
    if (run.machine_id === null || run.stop_requested_at === null) continue;
    const away = machines.machineById(run.machine_id);
    if (away && !away.machine.connected) closeStopAwayQuietly(run, away.machine.name);
  }

  const adopted = new Set(liveRuns().filter((r) => r.machine_id === null).map((r) => r.id));
  const poll = adopted.size ? setInterval(checkAdopted, options.pollMs ?? WATCH_POLL_MS) : undefined;
  checkAdopted();

  /** Every run that has not ended, on any machine. */
  function liveRuns(): LiveRun[] {
    return db
      .query(
        `SELECT r.*, t.ref, p.code AS project FROM ticket_runs r
         JOIN tickets t ON t.id = r.ticket_id JOIN projects p ON p.id = t.project_id
         WHERE r.ended_at IS NULL`,
      )
      .all() as LiveRun[];
  }

  function checkAdopted() {
    for (const run of liveRuns()) {
      if (!adopted.has(run.id) || run.pid === null) continue;
      if (isAlive({ pid: run.pid, sessionId: run.session_id })) continue;
      adopted.delete(run.id);
      settle(run.id, run.ref, runOutcome(run.log_path ?? "", null));
    }
    if (!adopted.size) clearInterval(poll);
  }

  /** Tickets with a run on that เครื่อง that has not ended — what removing the machine would close. */
  function openRunsOn(name: string): { ref: string; startedAt: string }[] {
    const { id } = machines.getMachine(name);
    return liveRuns()
      .filter((r) => r.machine_id === id)
      .map((r) => ({ ref: r.ref, startedAt: r.started_at }));
  }

  const ticketId = (ref: string) => (db.query("SELECT id FROM tickets WHERE ref = ?").get(ref) as { id: number }).id;

  /**
   * How this run works on the Ticket's PR, and on which branch. `fix` = repair the open PR
   * on its branch. A fix round after UAT on staging (`card.uatBranch`, recorded when the
   * owner asked — ADR-0008) always works on the round's branch; `uat` = its new PR is not
   * linked yet, so the job carries the MERGED one and the work goes towards a new PR;
   * `fresh` = no run of the round has begun yet (the Ticket's branch is still the merged
   * one) — not tied to the machine of the last run, and its step starts over.
   * `branch` = what the job hands the launcher: the round's, or the Ticket's with a PR to fix.
   */
  function prWork(card: Ticket): { fix: boolean; uat: boolean; fresh: boolean; branch: string | null } {
    const fix = prNeedsFix(card);
    const round = card.uatBranch;
    if (!round) return { fix, uat: false, fresh: false, branch: fix ? card.branch || null : null };
    return { fix, uat: card.pr?.state === "MERGED", fresh: card.branch !== round, branch: round };
  }

  /**
   * Start (or resume) work on a Ticket. It must be queued and not blocked, or
   * in-progress with nothing running, or in-review with a PR to fix (then it
   * goes back to in-progress, on the PR's branch). Resolves once OpenCode is up
   * — on another machine, once that machine's runner says so.
   */
  async function start(ref: string, input: { machine?: unknown } = {}): Promise<{ ticket: Ticket }> {
    const card = board.getTicket(ref);
    const project = board.getProject(card.project);
    const why = refusal(card, project.code);
    if (why) throw new BoardError("conflict", why);
    const target = chooseMachine(card, project.code, project.repoPath, input.machine);
    if (target && !target.connected) throw new BoardError("conflict", offline(target.name));

    starting.set(project.code, card.ref);
    try {
      return await (target ? dispatch(card, target) : run(card, project.repoPath));
    } finally {
      starting.delete(project.code);
    }
  }

  /**
   * Why the Ticket cannot run now, whichever machine is asked for, or null.
   * `start` refuses with these words and `where` shows them before รัน is
   * pressed: the rules live here only.
   */
  function refusal(card: Ticket, code: string): string | null {
    if (card.status !== "queued" && card.status !== "in-progress" && !(card.status === "in-review" && prNeedsFix(card))) {
      return `รัน ${card.ref} ไม่ได้ (สถานะ ${card.status}) — รันได้เฉพาะ Ticket ที่อยู่ในคิว กำลังทำ หรือมี PR ที่ต้องแก้`;
    }
    if (card.quotaStop) return `${card.ref} หยุดเพราะโควตา — ใส่กลับเข้าคิวก่อน`;
    if (card.blocked) {
      const waiting = card.blockedBy.filter((r) => board.getTicket(r).status !== "done");
      return `${card.ref} ยังถูกบล็อก — รอ ${waiting.join(", ")} เสร็จก่อน`;
    }
    // One run per ระบบ, whichever machine it is on.
    const live = liveRuns().find((r) => r.project === code);
    if (live) {
      const where = live.machine_id === null ? null : machines.machineById(live.machine_id)?.machine;
      const lost = where && !where.connected
        ? `${live.ref} ยังรันค้างอยู่บนเครื่อง ${where.name} ที่ขาดการติดต่อ — รอเครื่องนั้นกลับมาต่อ หรือถอดเครื่องนั้นถ้าไม่กลับมาแล้ว`
        : null;
      if (live.ref === card.ref) return lost ?? `${card.ref} กำลังรันอยู่ — หยุดการรันก่อนถ้าจะเริ่มใหม่`;
      return `รอ ${live.ref} จบก่อน · รันทีละงานต่อระบบ${lost ? ` (${lost})` : ""}`;
    }
    if (starting.has(code)) return `ระบบ ${code} กำลังเริ่มรันอยู่`;
    return null;
  }

  /**
   * The owner deletes a Ticket, in any status — not while a run holds it: one
   * starting, or one that has not ended (also on a เครื่อง out of touch, whose
   * run the owner can stop, which closes it). What it leaves on disk stays.
   */
  function deleteTicket(ref: string): { ticket: Ticket } {
    const card = board.getTicket(ref);
    if (starting.get(card.project) === card.ref) {
      throw new BoardError("conflict", `${card.ref} กำลังเริ่มรันอยู่ — รอให้เริ่มเสร็จ หยุดการรัน แล้วจึงลบ`);
    }
    if (liveRuns().some((r) => r.ref === card.ref)) {
      throw new BoardError("conflict", `${card.ref} ยังรันอยู่ — หยุดการรันก่อน แล้วจึงลบ`);
    }
    return { ticket: board.deleteTicket(card.ref) };
  }

  const offline = (name: string) => `เครื่อง ${name} ไม่ได้ต่ออยู่ — เปิด devboard runner ที่เครื่องนั้นก่อน`;

  /**
   * Where the Ticket's next run may go (ADR-0007): the server when the ระบบ has a
   * repo path there, and every เครื่อง that declared the ระบบ. A Ticket in
   * progress that ran before is pinned to the machine of its last run — its
   * session and unpushed commits are in that worktree. A removed เครื่อง no
   * longer holds the Ticket (one added again under the same name is another
   * machine), and a PR to fix is not pinned: its branch is pushed. Neither is a new
   * round of fixes after UAT: what came before is merged.
   */
  function candidates(card: Ticket, code: string, repoPath: string) {
    const remote = machines.machinesFor(code);
    const targets: RunTarget[] = [
      ...(repoPath ? [{ name: SERVER_MACHINE, connected: true }] : []),
      ...remote.map((m) => ({ name: m.name, connected: m.connected })),
    ];
    const last = card.status === "in-progress" && !prWork(card).fresh ? latestRunRow(db, ticketId(card.ref)) : null;
    const lastMachine = last && last.machine_id !== null ? machines.machineById(last.machine_id) : null;
    const pinned = last ? (last.machine_id === null ? SERVER_MACHINE : lastMachine && !lastMachine.removed ? lastMachine.machine.name : null) : null;
    return { pinned, targets, remote };
  }

  /**
   * What "รัน" would do with this Ticket, for whoever is about to ask for it (the
   * page): `choose` = the request must name one of `targets`. The one place this
   * rule lives — `start` decides with the same `candidates`.
   */
  function where(ref: string): RunPlacement {
    const card = board.getTicket(ref);
    const project = board.getProject(card.project);
    const { pinned, targets } = candidates(card, project.code, project.repoPath);
    const choose = pinned === null && targets.length > 1;
    let cannotRun = refusal(card, project.code);
    // The machine it would go to without asking, if there is exactly one; with none
    // yet, รัน is how the owner gets to set the repo's path.
    if (!cannotRun && (pinned !== null || targets.length === 1)) {
      try {
        const target = chooseMachine(card, project.code, project.repoPath, undefined);
        if (target && !target.connected) cannotRun = offline(target.name);
      } catch (err) {
        if (!(err instanceof BoardError) || err.kind !== "conflict") throw err;
        cannotRun = err.message;
      }
    }
    if (!cannotRun && choose && !targets.some((t) => t.connected)) {
      cannotRun = `ไม่มีเครื่องที่ต่ออยู่ — เปิด devboard runner ที่เครื่องที่มี repo ของระบบ ${project.code} ก่อน`;
    }
    return { project: project.code, pinned, targets, choose, cannotRun };
  }

  /** Which machine runs it: null = the server, else a เครื่อง. Pinned work stays; otherwise where the owner says, or the only machine there is. */
  function chooseMachine(card: Ticket, code: string, repoPath: string, wanted: unknown): Machine | null {
    if (wanted !== undefined && wanted !== null && typeof wanted !== "string") {
      throw new BoardError("invalid", "machine ต้องเป็นชื่อเครื่อง");
    }
    const asked = typeof wanted === "string" && wanted.trim() ? wanted.trim() : null;
    const { pinned, targets, remote } = candidates(card, code, repoPath);
    const names = targets.map((t) => t.name);
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

    let name: string;
    if (pinned) {
      if (asked && !same(asked, pinned)) {
        throw new BoardError("conflict", `${card.ref} ทำค้างอยู่บนเครื่อง ${pinned} (งานที่ยังไม่ push อยู่ใน worktree ที่นั่น) — รันต่อได้เฉพาะที่เครื่องนั้น`);
      }
      name = pinned;
    } else if (asked) {
      name = asked;
    } else if (names.length === 1) {
      name = names[0]!;
    } else if (names.length === 0) {
      throw new BoardError("conflict", `ยังไม่ได้ตั้ง path ของ repo ของระบบ ${code} — ตั้งในหน้าระบบ (เครื่อง server) หรือรัน devboard runner repo add ${code} <path> ที่เครื่องอื่น`);
    } else {
      throw new BoardError("invalid", `ระบบ ${code} รันได้หลายเครื่อง — ระบุ machine เป็นหนึ่งใน: ${names.join(", ")}`);
    }

    if (same(name, SERVER_MACHINE)) {
      if (!repoPath) throw new BoardError("conflict", `ยังไม่ได้ตั้ง path ของ repo ของระบบ ${code}`);
      return null;
    }
    const machine = remote.find((m) => same(m.name, name));
    if (machine) return machine;
    if (!machines.listMachines().some((m) => same(m.name, name))) throw new BoardError("invalid", `ไม่พบเครื่อง ${name}`);
    throw new BoardError("conflict", `เครื่อง ${name} ยังไม่ได้บอกว่า repo ของระบบ ${code} อยู่ที่ไหน — รัน devboard runner repo add ${code} <path> ที่เครื่องนั้น`);
  }

  /** Run on the server machine: this process makes the worktree and starts OpenCode. */
  async function run(card: Ticket, repo: string): Promise<{ ticket: Ticket }> {
    const id = ticketId(card.ref);
    const { fix, uat, fresh, branch } = prWork(card);
    const previous = fresh ? null : latestRunOn(db, id, null);
    let proc: Launched;
    try {
      proc = await launch(
        {
          ref: card.ref,
          title: card.title,
          branch,
          pr: fix || uat ? card.pr : null,
          previous: previous && { worktree: previous.worktree, sessionId: previous.session_id },
        },
        repo,
        { logDir, bin: options.bin, now },
      );
    } catch (err) {
      if (err instanceof LaunchError) throw new BoardError("conflict", err.message);
      throw err;
    }

    const runId = Number(
      db
        .query(
          "INSERT INTO ticket_runs (ticket_id, session_id, worktree, branch, log_path, pid, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        )
        .run(id, proc.sessionId, proc.worktree, proc.branch, proc.logPath, proc.pid, now().toISOString()).lastInsertRowid,
    );

    const early = await endedWithin(proc, graceMs);
    if (early !== null && early !== 0) {
      const { note } = runOutcome(proc.logPath, early);
      finish(runId, { failed: true, note });
      changed(card.ref);
      throw new BoardError("conflict", `เริ่มรัน ${card.ref} ไม่สำเร็จ: ${note}`);
    }

    began(card, proc.branch, proc.worktree, null, fresh);
    void proc.exited.then((code) => settle(runId, card.ref, runOutcome(proc.logPath, code)));
    return { ticket: board.getTicket(card.ref) };
  }

  /** OpenCode is up: Activity, where it works, and the Ticket moves to in-progress. */
  function began(card: Ticket, branch: string, worktree: string, machine: Machine | null, fresh: boolean) {
    const fix = prNeedsFix(card);
    desk.recordActivity({
      project: card.project,
      text: `รัน ${card.ref} ด้วย OpenCode${machine ? ` บนเครื่อง ${machine.name}` : ""}`,
    });
    // The Agent may have moved it already.
    const current = board.getTicket(card.ref);
    const step = !current.step || fresh ? "worktree" : fix && current.step === card.step ? "code" : null;
    board.recordTicketWork(card.ref, { branch, worktree, ...(step ? { step } : {}) });
    if (current.status === "queued" || (current.status === "in-review" && prNeedsFix(current))) {
      board.updateTicket(card.ref, { status: "in-progress", ...(current.by ? {} : { by: "opencode" }) }, "owner");
    }
  }

  // --- another machine ---------------------------------------------------------------

  /**
   * Hand the run to another machine's runner and wait for its word. No word in
   * time, or "could not start": the Ticket stays where it is, and the job is
   * gone — a runner that asks later does not get it.
   */
  function dispatch(card: Ticket, machine: Machine): Promise<{ ticket: Ticket }> {
    const { fix, uat, fresh, branch } = prWork(card);
    const previous = fresh ? null : latestRunOn(db, ticketId(card.ref), machine.id);
    const job: RunnerJob = {
      id: crypto.randomUUID(),
      project: card.project,
      ref: card.ref,
      title: card.title,
      branch,
      pr: (fix || uat) && card.pr ? { number: card.pr.number, state: card.pr.state, url: card.pr.url } : null,
      previousSessionId: previous?.session_id || null,
    };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => callOff(entry, `เครื่อง ${machine.name} ไม่ตอบว่าเริ่มรัน ${card.ref} ได้ภายใน ${Math.round(startTimeoutMs / 1000)} วินาที — ยกเลิกแล้ว ตรวจ devboard runner ที่เครื่องนั้น แล้วกดรันใหม่`),
        startTimeoutMs,
      );
      const entry: Pending = { job, machine, card, fresh, taken: false, timer, resolve, reject };
      pending.set(job.id, entry);
      const waiter = waiters.get(machine.id);
      if (waiter) {
        entry.taken = true;
        waiter.give(job);
      }
    });
  }

  /**
   * A runner asks for its machine's next job. Answers at once when one waits,
   * otherwise holds the request (it keeps the เครื่อง connected meanwhile) and
   * answers null after a while. `signal` = the runner went away.
   */
  function nextJob(machine: Machine, signal: AbortSignal): Promise<{ job: RunnerJob | null; stop: string[] }> {
    waiters.get(machine.id)?.give(null); // one poll per machine: the newer one wins
    const answer = (job: RunnerJob | null) => {
      const stop = stopsFor(machine.id);
      for (const id of stop) toldToStop.add(id);
      return { job, stop };
    };
    for (const entry of pending.values()) {
      if (entry.machine.id === machine.id && !entry.taken) {
        entry.taken = true;
        return Promise.resolve(answer(entry.job));
      }
    }
    // A stop this runner has not heard yet goes out at once; one it has heard rides along on every answer until the run ends.
    if (stopped || signal.aborted || stopsFor(machine.id).some((id) => !toldToStop.has(id))) return Promise.resolve(answer(null));
    return new Promise((resolve) => {
      const beatMs = Math.max(20, Math.min(15_000, Math.floor(machines.offlineAfterMs / 3)));
      const beat = setInterval(() => machines.seen(machine.id, machine.runnerVersion), beatMs);
      const hold = setTimeout(() => waiter.give(null), holdMs);
      const gone = () => waiter.give(null, false);
      const waiter: Waiter = {
        give(job, alive = true) {
          clearInterval(beat);
          clearTimeout(hold);
          signal.removeEventListener("abort", gone);
          if (waiters.get(machine.id) === waiter) waiters.delete(machine.id);
          if (alive && !stopped) machines.seen(machine.id, machine.runnerVersion);
          resolve(alive && !stopped ? answer(job) : { job, stop: [] });
        },
      };
      waiters.set(machine.id, waiter);
      signal.addEventListener("abort", gone);
    });
  }

  /** The job's wait is over, one way or the other: its clock stops and no poll or report finds it any more. */
  function noLongerWaiting(entry: Pending) {
    clearTimeout(entry.timer);
    pending.delete(entry.job.id);
  }

  /** The job will not become a run: the "รัน" request waiting for it fails with the reason. */
  function callOff(entry: Pending, why: string) {
    noLongerWaiting(entry);
    entry.reject(new BoardError("conflict", why));
  }

  /** The job as this machine may report on it; anyone else's is refused, an unknown one is gone. */
  function pendingOf(machine: Machine, jobId: string): Pending | null {
    const entry = pending.get(jobId);
    if (entry && entry.machine.id !== machine.id) throw notYours(machine);
    return entry ?? null;
  }

  function runOf(machine: Machine, jobId: string): LiveRun | null {
    const row = db
      .query(
        `SELECT r.*, t.ref, p.code AS project FROM ticket_runs r
         JOIN tickets t ON t.id = r.ticket_id JOIN projects p ON p.id = t.project_id WHERE r.job_id = ?`,
      )
      .get(jobId) as LiveRun | null;
    if (row && row.machine_id !== machine.id) throw notYours(machine);
    return row;
  }

  const notYours = (machine: Machine) => new BoardError("forbidden", `งานนี้ไม่ใช่ของเครื่อง ${machine.name}`);
  const gone = () => new BoardError("not-found", "บอร์ดไม่ได้รองานนี้แล้ว (ยกเลิก หรือหมดเวลา)");

  /** The runner says OpenCode is up on its machine. The worktree it names is kept for display only. */
  function reportStarted(machine: Machine, jobId: string, input: Record<string, unknown>) {
    const entry = pendingOf(machine, jobId);
    if (!entry) {
      if (runOf(machine, jobId)) return; // said twice (its first answer got lost)
      throw gone();
    }
    // Both are checked as the runner checks what the board sends it: the session is shown in a
    // command to copy and sent back to that runner; the branch is kept on the Ticket, and a later
    // run (here, or on any machine) hands it to git and puts it in the prompt.
    const { sessionId, branch } = input;
    if (!isSessionId(sessionId)) throw new BoardError("invalid", "sessionId ไม่ถูกต้อง");
    if (!isBranchName(branch)) throw new BoardError("invalid", "ชื่อ branch ไม่ถูกต้อง");
    const worktree = text(input.worktree, "worktree", 1000);
    noLongerWaiting(entry);
    try {
      db.query(
        "INSERT INTO ticket_runs (ticket_id, session_id, worktree, branch, started_at, machine_id, job_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(ticketId(entry.card.ref), sessionId, worktree, branch, now().toISOString(), machine.id, jobId);
      began(entry.card, branch, worktree, machine, entry.fresh);
      entry.resolve({ ticket: board.getTicket(entry.card.ref) });
    } catch (err) {
      entry.reject(err instanceof Error ? err : new Error(String(err)));
      throw err;
    }
  }

  /** The runner could not start it: the waiting "รัน" fails with the reason. */
  function reportFailed(machine: Machine, jobId: string, input: Record<string, unknown>) {
    const entry = pendingOf(machine, jobId);
    if (!entry) throw gone();
    const reason = typeof input.reason === "string" && input.reason.trim() ? clip(input.reason.trim(), 1000) : "ไม่ทราบเหตุผล";
    callOff(entry, `เริ่มรัน ${entry.card.ref} บนเครื่อง ${machine.name} ไม่สำเร็จ: ${reason}`);
  }

  /** The runner says the run is over, and how. */
  function reportEnded(machine: Machine, jobId: string, input: Record<string, unknown>) {
    const run = runOf(machine, jobId);
    if (!run) {
      if (pendingOf(machine, jobId)) throw new BoardError("conflict", "งานนี้ยังไม่ได้รายงานว่าเริ่ม");
      throw gone();
    }
    if (run.ended_at !== null) {
      // Said twice, or the board closed it first: the runner has it now, nothing more to stop there.
      stopWhenBack.delete(jobId);
      toldToStop.delete(jobId);
      return;
    }
    // "ok" means the end is kept. While shutting down nothing is written any more:
    // say so, and the runner — which keeps the end until it is taken — says it again later.
    if (stopped) throw new BoardError("unavailable", "บอร์ดกำลังปิด — รายงานอีกครั้งเมื่อบอร์ดกลับมา");
    record(run.id, run.ref, {
      failed: input.failed === true,
      note: typeof input.note === "string" ? clip(input.note, 1000) : "",
      ...(typeof input.log === "string" ? { log: lastLines(input.log, MAX_LOG_TAIL) } : {}),
      stopped: input.stopped === true,
    });
  }

  /**
   * The เครื่อง was removed: its runner can never report again, so what it was
   * running is closed here as failed, and a job on its way to it is called off.
   * The Ticket stays in progress and may run on another machine — with a new
   * session and worktree; what was not pushed from the removed machine is not there.
   */
  function machineRemoved(machine: { id: number; name: string }) {
    waiters.get(machine.id)?.give(null, false);
    for (const entry of [...pending.values()]) {
      if (entry.machine.id === machine.id) callOff(entry, `เครื่อง ${machine.name} ถูกถอด — ยกเลิกการรัน ${entry.card.ref}`);
    }
    for (const [job, id] of stopWhenBack) {
      if (id !== machine.id) continue;
      stopWhenBack.delete(job);
      toldToStop.delete(job);
    }
    for (const run of liveRuns()) {
      if (run.machine_id !== machine.id) continue;
      settle(run.id, run.ref, {
        failed: true,
        note: `เครื่องถูกถอด (${machine.name}) — งานที่ยังไม่ push บนเครื่องนั้นไม่ตามมา`,
      });
    }
  }

  // --- the end of a run --------------------------------------------------------------

  /**
   * The board itself noticed a run is over (its own process exited, its machine
   * was removed). Nobody waits for an answer: while shutting down it is left for
   * the next board process, and a failure to keep it is only logged.
   */
  function settle(runId: number, ref: string, outcome: Outcome) {
    if (stopped) return; // the database may be closed; the next board process picks it up
    try {
      record(runId, ref, outcome);
    } catch (err) {
      console.error("run: could not record the end", err);
    }
  }

  /**
   * The run is over: keep how it ended, and tell the owner if the Ticket is not
   * finished. A run that ended because the owner stopped it ends as stopped,
   * whatever the process said as it went; one that ended on its own keeps its
   * outcome, even if a stop was asked meanwhile. Said twice (the process ends
   * after the owner stopped it): the first end stays. Throws when it could not be kept.
   */
  function record(runId: number, ref: string, outcome: Outcome, why = "") {
    const row = db.query("SELECT stop_requested_at, job_id FROM ticket_runs WHERE id = ?").get(runId) as
      | { stop_requested_at: string | null; job_id: string | null }
      | null;
    const byOwner = outcome.stopped === true && row?.stop_requested_at != null;
    if (!finish(runId, byOwner ? { ...outcome, failed: false, note: STOPPED_NOTE } : outcome)) return;
    // Its stop is no longer sent, unless its machine has yet to hear it.
    if (row?.job_id && !stopWhenBack.has(row.job_id)) toldToStop.delete(row.job_id);
    const card = board.getTicket(ref);
    const unfinished = card.status === "in-progress" && !card.quotaStop;
    desk.recordActivity({
      project: card.project,
      text: byOwner
        ? `หยุดการรัน ${ref} ตามที่เจ้าของสั่ง${why}`
        : unfinished
          ? `OpenCode หยุดทำ ${ref} กลางทาง: ${clip(card.run?.note || "ไม่ทราบเหตุผล")}`
          : `OpenCode จบการรัน ${ref}`,
    });
    changed(ref, unfinished && !byOwner ? `${ref} หยุดกลางทาง` : undefined);
  }

  /** Keep how the run ended; false = it had ended already. */
  function finish(runId: number, outcome: Outcome): boolean {
    const { changes } = db
      .query("UPDATE ticket_runs SET ended_at = ?, failed = ?, note = ?, log_tail = COALESCE(?, log_tail) WHERE id = ? AND ended_at IS NULL")
      .run(now().toISOString(), outcome.failed ? 1 : 0, outcome.note, outcome.log ?? null, runId);
    return changes > 0;
  }

  // --- the log of a run --------------------------------------------------------------

  /**
   * OpenCode's log of the Ticket's latest run, as lines to read. On the server
   * it is the log file, live. Another เครื่อง keeps its log there and sends the
   * end of it with its report that the run ended; until then `note` says so.
   */
  function runLog(ref: string): RunLog {
    const card = board.getTicket(ref);
    const row = latestRunRow(db, ticketId(card.ref));
    if (!row || !card.run) throw new BoardError("not-found", `${card.ref} ยังไม่เคยรันจากบอร์ด — ยังไม่มี log`);
    const { machine, state } = card.run;
    let lines: string[] = [];
    let note = "";
    if (row.machine_id === null) lines = readableLog(row.log_path ? logTail(row.log_path, MAX_LOG_TAIL) : "");
    // A เครื่อง sends lines that are readable already (runner-protocol.ts).
    else if (row.log_tail !== null) lines = row.log_tail.split("\n").filter((line) => line.trim());
    else if (row.ended_at === null) note = `log อยู่ที่เครื่อง ${machine} — บอร์ดได้ท้าย log เมื่อการรันจบ ระหว่างนี้เปิด session ที่เครื่องนั้นเพื่อดูสด`;
    else note = `เครื่อง ${machine} ไม่ได้ส่ง log มากับรายงานว่าจบ — log อยู่ที่เครื่องนั้น`;
    if (!lines.length && !note) note = "ยังไม่มีอะไรใน log";
    return { ref: card.ref, machine, state, startedAt: row.started_at, endedAt: row.ended_at, lines, note };
  }

  // --- the owner stops a run ---------------------------------------------------------

  /**
   * Stop the Ticket's run. On the server the board stops OpenCode itself and the
   * run ends now. On another เครื่อง the board can only ask: its runner hears on
   * its next poll (at once when it is waiting), stops OpenCode, and reports the
   * end as usual — until then the run shows `stopRequestedAt`. A เครื่อง that is
   * not connected (now, or before its runner heard) cannot hear: the board ends
   * the run itself (`closeStopAway`). Asking twice is fine.
   */
  function halt(ref: string): { ticket: Ticket } {
    const card = board.getTicket(ref);
    const live = liveRuns().find((r) => r.ref === card.ref);
    if (!live) throw new BoardError("conflict", `${card.ref} ไม่ได้รันอยู่ — ไม่มีอะไรให้หยุด`);
    if (live.stop_requested_at === null) {
      db.query("UPDATE ticket_runs SET stop_requested_at = ? WHERE id = ?").run(now().toISOString(), live.id);
    }
    if (live.machine_id === null) {
      const proc = live.pid === null ? null : { pid: live.pid, sessionId: live.session_id };
      adopted.delete(live.id);
      if (proc && isAlive(proc)) {
        stopProcess(proc);
        record(live.id, card.ref, { failed: false, note: STOPPED_NOTE, stopped: true });
      } else {
        // It ended on its own before the board noticed: its log says how.
        record(live.id, card.ref, runOutcome(live.log_path ?? "", null));
      }
    } else {
      const machine = machines.machineById(live.machine_id)?.machine;
      if (machine && !machine.connected) {
        closeStopAway(live, machine.name);
      } else if (live.stop_requested_at === null) {
        desk.recordActivity({ project: card.project, text: `ส่งคำสั่งหยุด ${card.ref} ไปที่เครื่อง ${machine?.name ?? "?"}` });
        // A runner waiting for work hears it now; otherwise on its next poll.
        waiters.get(live.machine_id)?.give(null);
        changed(card.ref);
      }
    }
    return { ticket: board.getTicket(card.ref) };
  }

  /**
   * Jobs of this machine's runs the owner asked to stop that have not ended, and
   * those the board closed while the machine was away: the runner stops them
   * (again, harmlessly).
   */
  function stopsFor(machineId: number): string[] {
    const jobs = liveRuns()
      .filter((r) => r.machine_id === machineId && r.stop_requested_at !== null && r.job_id !== null)
      .map((r) => r.job_id!);
    for (const [job, id] of stopWhenBack) if (id === machineId) jobs.push(job);
    return jobs;
  }

  /**
   * The owner asked to stop a run whose เครื่อง is not connected: no runner is
   * there to hear it, so the board ends the run itself (the Ticket may run
   * again) and keeps the stop for that runner, should it come back. What the
   * runner reports later does not replace this end.
   */
  function closeStopAway(run: LiveRun, machine: string) {
    if (run.job_id !== null && run.machine_id !== null) stopWhenBack.set(run.job_id, run.machine_id);
    const why = ` — เครื่อง ${machine} ไม่ได้ต่ออยู่ บอร์ดปิดการรันเอง และตัวรันจะหยุด OpenCode เมื่อเครื่องกลับมา`;
    record(run.id, run.ref, { failed: false, note: STOPPED_NOTE, stopped: true }, why);
  }

  /** `closeStopAway` when the board itself notices (a machine dropped out, a restart): nobody waits for an answer. */
  function closeStopAwayQuietly(run: LiveRun, machine: string) {
    if (stopped) return;
    try {
      closeStopAway(run, machine);
    } catch (err) {
      console.error("run: could not close a stopped run", err);
    }
  }

  function changed(ref: string, toast?: string) {
    const ticket = board.getTicket(ref);
    board.changes.publish({ type: "ticket.updated", project: ticket.project, data: ticket, toast });
  }

  /** Board shutdown: runs keep going, this process just stops watching; nobody waits any more. */
  function stop() {
    stopped = true;
    unsubscribe();
    clearInterval(poll);
    for (const waiter of [...waiters.values()]) waiter.give(null);
    for (const entry of [...pending.values()]) callOff(entry, "บอร์ดกำลังปิด");
  }

  return { start, where, halt, deleteTicket, runLog, openRunsOn, nextJob, reportStarted, reportFailed, reportEnded, stop };
}

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new BoardError("invalid", `${field} ต้องเป็นข้อความ ยาวไม่เกิน ${max} ตัวอักษร`);
  }
  return value;
}
