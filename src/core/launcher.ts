import { closeSync, existsSync, mkdirSync, openSync, readSync, fstatSync, appendFileSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { clip, type TicketPr } from "./domain.ts";
import { runPrompt } from "./run-prompt.ts";

/**
 * The launcher — the part of "รัน" that happens on the machine holding the
 * repo (ADR-0006, ADR-0007): make the Ticket's worktree and branch, start
 * `opencode run` there as a detached process writing to a log file, and say
 * how it ended. It takes the job as data and answers with data; it knows no
 * database and no board, so the board (runner.ts) and a machine's runner use
 * the same code.
 */

/** What to run: everything here is data the board hands over. */
export type RunJob = {
  ref: string;
  title: string;
  /**
   * The branch to work on: the PR's (a PR may sit on another branch than `task/<ref>`), or a
   * fix round's after UAT on staging (`<branch>-uat<n>`, chosen by the board). Null = `task/<ref>`.
   */
  branch: string | null;
  /**
   * The PR this run repairs, or null for ordinary work. A MERGED one = UAT on staging asked
   * for changes and the round's new PR is not linked yet: the prompt asks for a new PR.
   */
  pr: TicketPr | null;
  /** The Ticket's latest run on this machine: the same worktree continues the same session. */
  previous: { worktree: string; sessionId: string } | null;
};

export type LaunchOptions = {
  /** Where run logs go; made 0700 if missing. */
  logDir: string;
  /** The opencode executable; found on PATH and in the usual folders by default. */
  bin?: string;
  now?: () => Date;
};

/** A started run. Everything but `exited` is plain data to store or report. */
export type Launched = {
  sessionId: string;
  worktree: string;
  branch: string;
  logPath: string;
  pid: number;
  /** The exit code, once the process ends. Only whoever launched it has this; later, ask `isAlive`. */
  exited: Promise<number>;
};

/** The run could not start; `message` is the reason, ready to show the owner. */
export class LaunchError extends Error {}

const MAX_NOTE = 1000;
const FETCH_TIMEOUT_MS = 20_000;
const LOG_TAIL_BYTES = 256 * 1024;
/** In the repo, where pick-task keeps its worktrees too. */
export const WORKTREES = ".claude/worktrees";

/** A process that fails within this long never started — the default grace on the board and on a machine's runner. */
export const START_GRACE_MS = 3000;

/** How often to look at a run whose process this one did not start itself (picked up after a restart). */
export const WATCH_POLL_MS = 5000;

/**
 * Make (or reuse) the worktree and start OpenCode in it. Resolves as soon as
 * the process is spawned — follow with `endedWithin` to learn whether it
 * stayed up. Throws LaunchError when there is no opencode, no worktree or no
 * process.
 */
export async function launch(job: RunJob, repo: string, options: LaunchOptions): Promise<Launched> {
  const now = options.now ?? (() => new Date());
  const path = searchPath();
  const bin = options.bin ?? Bun.which("opencode", { PATH: path });
  if (!bin || !existsSync(bin)) throw new LaunchError("ไม่พบคำสั่ง opencode ในเครื่องนี้");

  const name = job.ref.toLowerCase();
  let branch: string;
  let worktree: string;
  const round = uatRound(job);
  if (round) {
    branch = round.branch;
    worktree = await prepareUatWorktree(repo, join(repo, WORKTREES, `${name}-uat${round.n}`), branch);
  } else {
    // A PR opened by pick-task may sit on another branch, in another worktree.
    branch = (job.pr && job.branch) || `task/${name}`;
    const own = join(repo, WORKTREES, name);
    worktree = job.pr ? await preparePrWorktree(repo, own, branch) : own;
    if (!job.pr) await prepareWorktree(repo, worktree, branch);
  }

  // The same worktree means the same conversation; a session belongs to its folder.
  const sessionId =
    job.previous?.worktree === worktree ? job.previous.sessionId : `ses_devboard${crypto.randomUUID().replaceAll("-", "")}`;

  mkdirSync(options.logDir, { recursive: true, mode: 0o700 });
  const logPath = join(options.logDir, `${name}-${now().getTime()}.log`);
  const log = openSync(logPath, "a", 0o600);
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn(
      [bin, "run", "--session", sessionId, "--auto", "--format", "json", "--title", `${job.ref} ${clip(job.title, 80)}`,
        runPrompt(job.ref, branch, job.pr)],
      { cwd: worktree, env: { ...process.env, PATH: path, PWD: worktree }, stdin: "ignore", stdout: log, stderr: log, detached: true },
    );
  } catch (err) {
    throw new LaunchError(`เริ่ม opencode ไม่ได้: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    closeSync(log);
  }
  proc.unref();
  return { sessionId, worktree, branch, logPath, pid: proc.pid, exited: proc.exited };
}

/**
 * Wait out the grace period: the exit code if the process ended within it,
 * null if it is still up. A non-zero code here means the run never started.
 */
export function endedWithin(run: Pick<Launched, "exited">, graceMs: number): Promise<number | null> {
  return Promise.race([run.exited, Bun.sleep(graceMs).then(() => null)]);
}

/** The pid is still this run (pids are reused): its command line carries the session id. */
export function isAlive(run: { pid: number; sessionId: string }): boolean {
  const ps = Bun.spawnSync(["ps", "-ww", "-o", "command=", "-p", String(run.pid)], {
    env: { ...process.env, PATH: searchPath() },
    stdout: "pipe",
    stderr: "ignore",
  });
  return ps.stdout.toString().includes(run.sessionId);
}

/**
 * Stop a run: SIGTERM to its process group (it was started detached, so the
 * group is OpenCode and what it started). Only while the pid is still this run.
 */
export function stopProcess(run: { pid: number; sessionId: string }) {
  if (!isAlive(run)) return;
  try {
    process.kill(-run.pid, "SIGTERM");
  } catch {
    try {
      process.kill(run.pid, "SIGTERM");
    } catch {
      // already gone
    }
  }
}

/**
 * How a run ended, from its exit code and the end of its log. `exitCode` null
 * = unknown (the process outlived whoever started it): the log decides.
 * `note` is the last error or the Agent's last words, at most 1000 characters.
 */
export function runOutcome(logPath: string, exitCode: number | null): { failed: boolean; note: string } {
  const log = readLog(logPath);
  const failed = exitCode === null ? log.error !== "" : exitCode !== 0;
  return { failed, note: clip(failed ? log.error || log.tail || `exit ${exitCode}` : log.text, MAX_NOTE) };
}

/** A board or runner started by launchd / systemd has a bare PATH; add where developer tools usually are. */
export function searchPath(): string {
  const home = homedir();
  const extra = [".opencode/bin", ".local/bin", ".bun/bin"].map((d) => join(home, d));
  const current = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  return [...new Set([...current, ...extra, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"])].join(delimiter);
}

export async function git(cwd: string, args: string[], timeout?: number): Promise<{ ok: boolean; out: string; err: string }> {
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
  if (!added.ok) throw new LaunchError(`สร้าง worktree ไม่ได้: ${clip(added.err, 300)}`);
}

/** The worktree holding the PR's branch, made from the local or origin branch if there is none. Never a new branch. */
async function preparePrWorktree(repo: string, own: string, branch: string): Promise<string> {
  const current = existsSync(join(own, ".git")) ? (await git(own, ["branch", "--show-current"])).out : "";
  if (current === branch) return own;
  await git(repo, ["worktree", "prune"]);
  const [main, ...others] = (await git(repo, ["worktree", "list", "--porcelain"])).out.split("\n\n").map((entry) => ({
    path: /^worktree (.+)$/m.exec(entry)?.[1] ?? "",
    branch: /^branch refs\/heads\/(.+)$/m.exec(entry)?.[1] ?? "",
  }));
  if (main?.branch === branch) throw new LaunchError(`branch ${branch} เปิดอยู่ใน checkout หลัก — สลับ branch ก่อนแล้วรันใหม่`);
  const holder = others.find((w) => w.branch === branch);
  if (holder) return holder.path;
  if (current) throw new LaunchError(`worktree ${own} อยู่บน branch ${current} ไม่ใช่ ${branch} ของ PR`);

  await ignoreWorktrees(repo);
  const has = async (ref: string) => (await git(repo, ["show-ref", "--verify", "--quiet", ref])).ok;
  let args = [own, branch];
  if (!(await has(`refs/heads/${branch}`))) {
    await git(repo, ["fetch", "--quiet", "origin"], FETCH_TIMEOUT_MS);
    if (!(await has(`refs/remotes/origin/${branch}`))) throw new LaunchError(`ไม่พบ branch ${branch} ของ PR ใน repo`);
    args = ["--track", "-b", branch, own, `origin/${branch}`];
  }
  const added = await git(repo, ["worktree", "add", ...args]);
  if (!added.ok) throw new LaunchError(`สร้าง worktree ไม่ได้: ${clip(added.err, 300)}`);
  return own;
}

const UAT_ROUND = /-uat(\d+)$/;

/** The job is a fix round after UAT on staging: on its `-uat<n>` branch, before its PR or with it open. */
function uatRound(job: RunJob): { branch: string; n: number } | null {
  if (job.pr && job.pr.state !== "MERGED") return null; // a PR to fix: its branch, as any PR's
  const n = job.branch ? UAT_ROUND.exec(job.branch)?.[1] : undefined;
  if (job.branch && n) return { branch: job.branch, n: Number(n) };
  if (job.pr) throw new LaunchError("PR ของ Ticket นี้ merge แล้ว แต่บอร์ดไม่ได้บอก branch ของรอบแก้หลัง UAT");
  return null;
}

/**
 * Fixes after UAT on staging, on the round's branch the board chose: go on in the worktree
 * that holds it, or make one — from the branch here or on origin if the round began
 * elsewhere, else new from origin's latest main (the merged PR's work is there).
 */
async function prepareUatWorktree(repo: string, own: string, branch: string): Promise<string> {
  if (existsSync(join(own, ".git")) && (await git(own, ["branch", "--show-current"])).out === branch) return own;
  await git(repo, ["worktree", "prune"]);
  const [main, ...others] = (await git(repo, ["worktree", "list", "--porcelain"])).out.split("\n\n").map((entry) => ({
    path: /^worktree (.+)$/m.exec(entry)?.[1] ?? "",
    branch: /^branch refs\/heads\/(.+)$/m.exec(entry)?.[1] ?? "",
  }));
  if (main?.branch === branch) throw new LaunchError(`branch ${branch} เปิดอยู่ใน checkout หลัก — สลับ branch ก่อนแล้วรันใหม่`);
  const holder = others.find((w) => w.branch === branch);
  if (holder) return holder.path;
  if (existsSync(own)) throw new LaunchError(`มีโฟลเดอร์ ${own} อยู่แล้ว แต่ไม่ได้อยู่บน branch ${branch}`);

  await ignoreWorktrees(repo);
  const has = async (ref: string) => (await git(repo, ["show-ref", "--verify", "--quiet", ref])).ok;
  let args: string[];
  if (await has(`refs/heads/${branch}`)) args = [own, branch];
  else {
    const from = await baseRef(repo); // fetches origin
    args = (await has(`refs/remotes/origin/${branch}`))
      ? ["--track", "-b", branch, own, `origin/${branch}`]
      : ["--no-track", "-b", branch, own, from];
  }
  const added = await git(repo, ["worktree", "add", ...args]);
  if (!added.ok) throw new LaunchError(`สร้าง worktree ไม่ได้: ${clip(added.err, 300)}`);
  return own;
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

/**
 * The last `maxBytes` of a run's log, cut at a line start; "" when there is no
 * log (yet). What the board shows as the log and what a runner sends with its
 * report that the run ended.
 */
export function logTail(path: string, maxBytes: number): string {
  try {
    const fd = openSync(path, "r");
    try {
      const size = fstatSync(fd).size;
      const buffer = Buffer.alloc(Math.min(size, maxBytes));
      readSync(fd, buffer, 0, buffer.length, size - buffer.length);
      const raw = buffer.toString("utf8");
      return buffer.length < size ? raw.slice(raw.indexOf("\n") + 1) : raw;
    } finally {
      closeSync(fd);
    }
  } catch {
    return "";
  }
}

/**
 * An `opencode run --format json` log as lines a person reads: what the Agent
 * said, the tools it used (`bash · bun test`), errors, and any plain line.
 * Step markers and other bookkeeping events are left out.
 */
export function readableLog(raw: string): string[] {
  const lines: string[] = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      if (!line.startsWith("{")) lines.push(line.trim());
      continue;
    }
    if (!event || typeof event !== "object") continue;
    if (event.type === "text" && event.part?.text) lines.push(String(event.part.text).trim());
    else if (event.type === "tool_use" && event.part?.tool) {
      const title = event.part.state?.title;
      lines.push(`${event.part.tool}${title ? ` · ${String(title)}` : ""}`);
    } else if (event.type === "error") lines.push(`ผิดพลาด: ${String(event.error?.message ?? event.error?.type ?? "error")}`);
  }
  return lines;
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
