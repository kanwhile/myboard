import type { Database } from "bun:sqlite";
import { closeSync, existsSync, mkdirSync, openSync, readSync, fstatSync, appendFileSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import type { AgentDesk } from "./agents.ts";
import { clip, type Board } from "./board.ts";
import { BoardError, type Ticket } from "./domain.ts";
import { runPrompt } from "./run-prompt.ts";
import { latestRunRow, type RunRow } from "./runs.ts";

/**
 * Board Core — "▶ รัน" (ADR-0006): start OpenCode on a Ticket.
 *
 * The board makes the Ticket's worktree and branch, then starts `opencode run`
 * there as a detached process writing to a log file, so it outlives a board
 * restart. The board only watches for the process to end; the Agent reports its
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

const MAX_NOTE = 1000;
const FETCH_TIMEOUT_MS = 20_000;
const LOG_TAIL_BYTES = 256 * 1024;
/** In the repo, where pick-task keeps its worktrees too. */
const WORKTREES = ".claude/worktrees";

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
      if (!adopted.has(run.id) || isAlive(run)) continue;
      adopted.delete(run.id);
      settle(run.id, run.ref, null);
    }
    if (!adopted.size) clearInterval(poll);
  }

  /**
   * Start (or resume) work on a Ticket. It must be queued and not blocked, or
   * in-progress with nothing running. Resolves once OpenCode is up.
   */
  async function start(ref: string): Promise<{ ticket: Ticket }> {
    const card = board.getTicket(ref);
    const project = board.getProject(card.project);
    if (card.status !== "queued" && card.status !== "in-progress") {
      throw new BoardError("conflict", `รัน ${card.ref} ไม่ได้ (สถานะ ${card.status}) — รันได้เฉพาะ Ticket ที่อยู่ในคิวหรือกำลังทำ`);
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
      return await launch(card, project.repoPath);
    } finally {
      starting.delete(project.code);
    }
  }

  async function launch(card: Ticket, repo: string): Promise<{ ticket: Ticket }> {
    const path = searchPath();
    const bin = options.bin ?? Bun.which("opencode", { PATH: path });
    if (!bin || !existsSync(bin)) throw new BoardError("conflict", "ไม่พบคำสั่ง opencode ในเครื่องนี้");
    const { id: ticketId } = db.query("SELECT id FROM tickets WHERE ref = ?").get(card.ref) as { id: number };

    const name = card.ref.toLowerCase();
    const branch = `task/${name}`;
    const worktree = join(repo, WORKTREES, name);
    await prepareWorktree(repo, worktree, branch);

    // The same worktree means the same conversation; a session belongs to its folder.
    const previous = latestRunRow(db, ticketId);
    const sessionId =
      previous?.worktree === worktree ? previous.session_id : `ses_devboard${crypto.randomUUID().replaceAll("-", "")}`;

    mkdirSync(logDir, { recursive: true, mode: 0o700 });
    const logPath = join(logDir, `${name}-${now().getTime()}.log`);
    const log = openSync(logPath, "a", 0o600);
    let proc: ReturnType<typeof Bun.spawn>;
    try {
      proc = Bun.spawn(
        [bin, "run", "--session", sessionId, "--auto", "--format", "json", "--title", `${card.ref} ${clip(card.title, 80)}`,
          runPrompt(card.ref, branch)],
        { cwd: worktree, env: { ...process.env, PATH: path, PWD: worktree }, stdin: "ignore", stdout: log, stderr: log, detached: true },
      );
    } catch (err) {
      throw new BoardError("conflict", `เริ่ม opencode ไม่ได้: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      closeSync(log);
    }
    proc.unref();

    const runId = Number(
      db
        .query(
          "INSERT INTO ticket_runs (ticket_id, session_id, worktree, log_path, pid, started_at) VALUES (?, ?, ?, ?, ?, ?)",
        )
        .run(ticketId, sessionId, worktree, logPath, proc.pid, now().toISOString()).lastInsertRowid,
    );

    const early = await Promise.race([proc.exited, Bun.sleep(graceMs).then(() => null)]);
    if (early !== null && early !== 0) {
      const note = finish(runId, early);
      changed(card.ref);
      throw new BoardError("conflict", `เริ่มรัน ${card.ref} ไม่สำเร็จ: ${note}`);
    }

    desk.recordActivity({ project: card.project, text: `▶ รัน ${card.ref} ด้วย OpenCode` });
    // The Agent may have moved it already.
    const current = board.getTicket(card.ref);
    board.recordTicketWork(card.ref, { branch, worktree, ...(current.step ? {} : { step: "worktree" as const }) });
    if (current.status === "queued") {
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
        text: unfinished ? `⏹ OpenCode หยุดทำ ${ref} กลางทาง: ${clip(card.run?.note || "ไม่ทราบเหตุผล")}` : `⏹ OpenCode จบการรัน ${ref}`,
      });
      changed(ref, unfinished ? `⏹ ${ref} หยุดกลางทาง` : undefined);
    } catch (err) {
      console.error("run: could not record the end", err);
    }
  }

  /** `exitCode` null = unknown (the process outlived the board that started it): the log decides. */
  function finish(runId: number, exitCode: number | null): string {
    const { log_path } = db.query("SELECT log_path FROM ticket_runs WHERE id = ?").get(runId) as { log_path: string };
    const log = readLog(log_path);
    const failed = exitCode === null ? log.error !== "" : exitCode !== 0;
    const note = clip(failed ? log.error || log.tail || `exit ${exitCode}` : log.text, MAX_NOTE);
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

/** A board started by launchd / systemd has a bare PATH; add where developer tools usually are. */
function searchPath(): string {
  const home = homedir();
  const extra = [".opencode/bin", ".local/bin", ".bun/bin"].map((d) => join(home, d));
  const current = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  return [...new Set([...current, ...extra, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"])].join(delimiter);
}

async function git(cwd: string, args: string[], timeout?: number): Promise<{ ok: boolean; out: string; err: string }> {
  try {
    const proc = Bun.spawn(["git", ...args], {
      cwd,
      env: { ...process.env, PATH: searchPath(), GIT_TERMINAL_PROMPT: "0" },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout,
    });
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    return { ok: code === 0, out: out.trim(), err: err.trim() };
  } catch (err) {
    return { ok: false, out: "", err: err instanceof Error ? err.message : String(err) };
  }
}

/** Reuse the Ticket's worktree, or make it on its branch, new from origin's default branch. */
async function prepareWorktree(repo: string, worktree: string, branch: string) {
  if (existsSync(join(worktree, ".git"))) return;
  await ignoreWorktrees(repo);
  await git(repo, ["worktree", "prune"]);
  const exists = (await git(repo, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`])).ok;
  const args = exists ? [worktree, branch] : ["--no-track", "-b", branch, worktree, await baseRef(repo)];
  const added = await git(repo, ["worktree", "add", ...args]);
  if (!added.ok) throw new BoardError("conflict", `สร้าง worktree ไม่ได้: ${clip(added.err, 300)}`);
}

async function baseRef(repo: string): Promise<string> {
  if (!(await git(repo, ["remote", "get-url", "origin"])).ok) return "HEAD";
  // Offline is fine: branch from what was fetched last.
  await git(repo, ["fetch", "--quiet", "origin"], FETCH_TIMEOUT_MS);
  for (const ref of ["origin/HEAD", "origin/main", "origin/master"]) {
    if ((await git(repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])).ok) return ref;
  }
  return "HEAD";
}

/** Keep the worktrees out of the owner's `git status`, without touching the repo's .gitignore. */
async function ignoreWorktrees(repo: string) {
  if ((await git(repo, ["check-ignore", "-q", `${WORKTREES}/x`])).ok) return;
  const { ok, out } = await git(repo, ["rev-parse", "--git-path", "info/exclude"]);
  if (!ok) return;
  const file = resolve(repo, out);
  mkdirSync(dirname(file), { recursive: true });
  const before = existsSync(file) ? readFileSync(file, "utf8") : "";
  appendFileSync(file, `${before && !before.endsWith("\n") ? "\n" : ""}${WORKTREES}/\n`);
}

/** The pid is still this run (pids are reused): its command line carries the session id. */
function isAlive(run: RunRow): boolean {
  const ps = Bun.spawnSync(["ps", "-ww", "-o", "command=", "-p", String(run.pid)], {
    env: { ...process.env, PATH: searchPath() },
    stdout: "pipe",
    stderr: "ignore",
  });
  return ps.stdout.toString().includes(run.session_id);
}

/** Last error, last text from the Agent and last plain line of an `--format json` log. */
function readLog(path: string): { error: string; text: string; tail: string } {
  const found = { error: "", text: "", tail: "" };
  let raw = "";
  try {
    const fd = openSync(path, "r");
    try {
      const size = fstatSync(fd).size;
      const buffer = Buffer.alloc(Math.min(size, LOG_TAIL_BYTES));
      readSync(fd, buffer, 0, buffer.length, size - buffer.length);
      raw = buffer.toString("utf8");
    } finally {
      closeSync(fd);
    }
  } catch {
    return found;
  }
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line);
      if (event.type === "error") found.error = String(event.error?.message ?? event.error?.type ?? "error");
      if (event.type === "text" && event.part?.text) {
        found.text = String(event.part.text).trim();
        found.error = ""; // it went on after the error
      }
    } catch {
      if (!line.startsWith("{")) found.tail = line.trim();
    }
  }
  return found;
}
