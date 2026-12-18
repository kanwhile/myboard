import type { Paths } from "../cli/paths.ts";
import { connectedAgent } from "../cli/connect.ts";
import { clip } from "../core/domain.ts";
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { endedWithin, isAlive, launch, LaunchError, logTail, readableLog, runOutcome, stopProcess, type Launched, type RunJob } from "../core/launcher.ts";
import { callBoard } from "./client.ts";
import { readRunnerConfig, type RunnerConfig } from "./config.ts";
import { isBranchName, isSessionId, lastLines, MAX_LOG_TAIL, type RunnerJob } from "../core/runner-protocol.ts";
import { repoPaths } from "./repos.ts";
import { recordsWithPendingRun, runLogDir, runRecord, saveRunRecord, updatePending, type RunRecord } from "./runs.ts";

/**
 * One run on this machine, from the job the board handed over to the report
 * that it ended (ADR-0007). The job is data: the repo's path comes from this
 * machine's config, the worktree of an earlier session from this machine's own
 * record, and everything in the job is checked before it gets near a path or
 * a git command.
 */

export type JobContext = {
  paths: Paths;
  /** A process that fails within this long never started. */
  graceMs: number;
  /** First delay before telling the board again when it did not answer. */
  retryMs: number;
  /** How often to look at a run this process did not start itself (picked up after a restart). */
  pollMs: number;
  /** The runner is stopping: runs go on, this process stops waiting for them. */
  stopping: AbortSignal;
  log(text: string): void;
};

const CODE = /^[A-Z0-9]+(-[A-Z0-9]+)*$/;
export const REF = /^[A-Z0-9]+(-[A-Z0-9]+)*-\d+$/;

/** The job, if it is one this runner will act on; a string says what is wrong with it. */
export function checkJob(value: unknown): RunnerJob | string {
  const v = value as Record<string, any> | null;
  if (!v || typeof v !== "object") return "งานไม่ใช่ object";
  if (typeof v.id !== "string" || !/^[\w-]{1,100}$/.test(v.id)) return "id ของงานไม่ถูกต้อง";
  if (typeof v.project !== "string" || !CODE.test(v.project)) return "รหัสระบบไม่ถูกต้อง";
  if (typeof v.ref !== "string" || v.ref.length > 80 || !REF.test(v.ref)) return "ref ของ Ticket ไม่ถูกต้อง";
  if (typeof v.title !== "string") return "ชื่อ Ticket ไม่ถูกต้อง";
  if (v.branch !== null && !isBranchName(v.branch)) return "ชื่อ branch ไม่ถูกต้อง";
  if (v.previousSessionId !== null && !isSessionId(v.previousSessionId)) return "session เดิมไม่ถูกต้อง";
  let pr: RunnerJob["pr"] = null;
  if (v.pr !== null) {
    const p = v.pr;
    // The link is optional on the board (an Agent may report a PR by number only) and is never run.
    if (!p || !Number.isInteger(p.number) || typeof p.state !== "string" || typeof p.url !== "string" || !/^(https?:\/\/\S+)?$/i.test(p.url)) {
      return "PR ไม่ถูกต้อง";
    }
    pr = { number: p.number, state: p.state.slice(0, 40), url: p.url.slice(0, 500) };
  }
  return {
    id: v.id,
    project: v.project,
    ref: v.ref,
    title: v.title.slice(0, 500),
    branch: v.branch,
    pr,
    previousSessionId: v.previousSessionId,
  };
}

export async function handleJob(ctx: JobContext, raw: unknown): Promise<void> {
  const job = checkJob(raw);
  const config = readRunnerConfig(ctx.paths); // fresh: `runner repo add` may have run since the runner started
  if (!config) return;
  const id = typeof job === "string" ? (raw as any)?.id : job.id;
  const report = (what: "started" | "failed" | "ended", body: unknown) =>
    callBoard(config, `/api/runner/jobs/${encodeURIComponent(String(id))}/${what}`, { body });
  const cannot = async (reason: string) => {
    ctx.log(`เริ่มงานไม่ได้: ${reason}`);
    await report("failed", { reason });
  };
  if (typeof job === "string") return cannot(`ตัวรันไม่รับงานนี้ (${job})`);

  const repo = repoPaths(config)[job.project];
  if (!repo) {
    return cannot(`เครื่องนี้ยังไม่ได้ตั้ง repo ของระบบ ${job.project} — รัน devboard runner repo add ${job.project} <path> ที่เครื่องนี้`);
  }
  if (!(await connectedAgent("opencode", config.board, ctx.paths))) {
    return cannot("OpenCode บนเครื่องนี้ยังไม่ได้เชื่อมกับบอร์ด — รัน devboard connect opencode ที่เครื่องนี้ก่อน");
  }

  // The session the board names continues only in the worktree this machine recorded for it.
  const known = runRecord(ctx.paths, config.board, job.ref);
  const previous: RunJob["previous"] =
    job.previousSessionId && known && known.last.sessionId === job.previousSessionId
      ? { worktree: known.last.worktree, sessionId: known.last.sessionId }
      : null;

  let run: Launched;
  try {
    run = await launch(
      { ref: job.ref, title: job.title, branch: job.branch, pr: job.pr as RunJob["pr"], previous },
      repo,
      { logDir: runLogDir(ctx.paths) },
    );
  } catch (err) {
    if (err instanceof LaunchError) return cannot(err.message);
    return cannot(`ตัวรันผิดพลาด: ${err instanceof Error ? err.message : String(err)}`);
  }
  saveRunRecord(ctx.paths, {
    board: config.board,
    ref: job.ref,
    project: job.project,
    last: { sessionId: run.sessionId, worktree: run.worktree, branch: run.branch },
    pending: { jobId: job.id, pid: run.pid, logPath: run.logPath, startedAt: new Date().toISOString(), accepted: false, outcome: null },
  });
  const forget = () => updatePending(ctx.paths, job.ref, job.id, null);

  const early = await endedWithin(run, ctx.graceMs);
  if (early !== null && early !== 0) {
    forget();
    return cannot(runOutcome(run.logPath, early).note);
  }

  const accepted = await sayStarted(ctx, config, { ref: job.ref, jobId: job.id, pid: run.pid, last: { sessionId: run.sessionId, worktree: run.worktree, branch: run.branch } });
  if (!accepted) return; // null: the runner stops, the run goes on and the next runner asks again
  ctx.log(`เริ่มรัน ${job.ref} แล้ว — ${run.worktree}`);

  const code = await Promise.race([run.exited, aborted(ctx.stopping)]);
  if (code === null) return; // the runner stops; the run goes on and its record stays pending
  await reportEnd(ctx, config, { ref: job.ref, jobId: job.id, logPath: run.logPath, worktree: run.worktree }, runOutcome(run.logPath, code));
}

/** Double the wait between tries, up to 6x. */
const backoff = (ctx: JobContext, wait: number) => Math.min(wait * 2, ctx.retryMs * 6);

/**
 * Tell the board OpenCode is up, until the board gives an answer about this
 * job. The board may have taken a start whose answer never arrived (then it has
 * a run that only this runner can end), so nothing but its own "no" (a 4xx: it
 * gave up on the job, or will not have it) stops OpenCode and clears the record;
 * no answer, a 5xx, a token or protocol it does not take — ask again, for as
 * long as it takes.
 *
 * true = the board has the run · false = it does not want it (stopped and
 * cleared here) · null = the runner is stopping; the record stays as it is.
 */
async function sayStarted(
  ctx: JobContext,
  config: RunnerConfig,
  run: { ref: string; jobId: string; pid: number; last: RunRecord["last"] },
): Promise<boolean | null> {
  let said = false;
  for (let wait = ctx.retryMs; ; wait = backoff(ctx, wait)) {
    const reply = await callBoard(config, `/api/runner/jobs/${encodeURIComponent(run.jobId)}/started`, { body: run.last });
    if (reply.ok) {
      updatePending(ctx.paths, run.ref, run.jobId, { accepted: true });
      return true;
    }
    if (reply.reason === "refused") {
      ctx.log(`บอร์ดไม่รับว่า ${run.ref} เริ่มแล้ว (${reply.message}) — หยุด OpenCode ของงานนี้`);
      stopProcess({ pid: run.pid, sessionId: run.last.sessionId });
      updatePending(ctx.paths, run.ref, run.jobId, null);
      return false;
    }
    if (!said) ctx.log(`ยังบอกบอร์ดไม่ได้ว่า ${run.ref} เริ่มแล้ว (${reply.message}) — OpenCode ทำต่อ จะบอกใหม่เอง`);
    said = true;
    await Promise.race([Bun.sleep(wait), aborted(ctx.stopping)]);
    if (ctx.stopping.aborted) return null;
  }
}

/**
 * The run is over: write how it ended next to its record first, then keep
 * telling the board until it has answered about this run (it may be down, or
 * the tunnel is, or it is shutting down and says so with a 5xx). Saying it
 * twice changes nothing on the board, so a runner that restarts in between
 * just says it again.
 */
async function reportEnd(
  ctx: JobContext,
  config: RunnerConfig,
  run: { ref: string; jobId: string; logPath: string; worktree: string },
  outcome: { failed: boolean; note: string },
  known = false,
) {
  const { ref, jobId } = run;
  // Whether it ended because this runner stopped it, or on its own (before or after the owner asked).
  const stopped = runRecord(ctx.paths, config.board, ref)?.pending?.stopped === true;
  if (!known) {
    outcome = { failed: outcome.failed, note: clip(outcome.note, 1000) };
    updatePending(ctx.paths, ref, jobId, { outcome });
    ctx.log(`${ref} จบการรัน${outcome.failed ? " (ไม่สำเร็จ)" : ""}`);
  }
  for (let wait = ctx.retryMs; !ctx.stopping.aborted; wait = backoff(ctx, wait)) {
    // The end of the log goes along, as lines to read: the board has no other way to show it.
    // Neither it nor the note may carry a path of this machine (ADR-0007).
    const hide = localPaths(config, run.worktree);
    const reply = await callBoard(config, `/api/runner/jobs/${encodeURIComponent(jobId)}/ended`, {
      body: { ...outcome, note: hide(outcome.note), log: readableTail(run.logPath, hide), ...(stopped ? { stopped } : {}) },
    });
    // Only the board's own answer about this run ends it here: it has the end now, or (4xx) it
    // no longer has such a run to end — closed there already, e.g. its machine was removed and added again.
    if (reply.ok || reply.reason === "refused") {
      if (!reply.ok) ctx.log(`บอร์ดไม่รับรายงานจบของ ${ref} (${reply.message}) — ไม่มีอะไรต้องรายงานอีก`);
      return updatePending(ctx.paths, ref, jobId, null);
    }
    await Promise.race([Bun.sleep(wait), aborted(ctx.stopping)]);
  }
}

/** How much of OpenCode's raw log to read for the lines sent: its JSON events are far longer than the lines. */
const RAW_LOG_READ = 8 * MAX_LOG_TAIL;

/** The end of the run's log as lines to read, this machine's paths hidden, within MAX_LOG_TAIL bytes. */
function readableTail(logPath: string, hide: (text: string) => string): string {
  const lines = readableLog(logTail(logPath, RAW_LOG_READ));
  return lastLines(lines.map((line) => hide(line) + "\n").join(""), MAX_LOG_TAIL);
}

/**
 * Replaces this machine's folders in text bound for the board: the run's
 * worktree, every repo in `runner.json`, and HOME — each as given and as the
 * file system resolves it (macOS: /var is /private/var).
 */
export function localPaths(config: RunnerConfig, worktree: string): (text: string) => string {
  const named: [string, string][] = [];
  const add = (path: string, token: string) => {
    for (const p of new Set([path, real(path)])) if (p.length > 1) named.push([p.replace(/\/+$/, ""), token]);
  };
  if (worktree) add(worktree, "<worktree>");
  for (const repo of Object.values(repoPaths(config))) add(repo, "<repo>");
  add(process.env.HOME || homedir(), "~");
  named.sort((a, b) => b[0].length - a[0].length); // the worktree is inside a repo, the repos are inside HOME
  return (text) => named.reduce((out, [path, token]) => out.replaceAll(path, token), text);
}

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * A runner that starts again takes over the runs the one before it left
 * unfinished (`runner-runs.json`): OpenCode is its own process and went on
 * without a runner. Each is watched until its process is gone — the pid counts
 * only while its command line still carries the run's session id, as the board
 * does for its own runs — and then reported. The exit code is unknown by then,
 * so the log decides how it ended.
 */
export function resumeRuns(ctx: JobContext, config: RunnerConfig): Promise<void> {
  return Promise.all(
    recordsWithPendingRun(ctx.paths, config.board).map((record) =>
      resume(ctx, config, record).catch((err) => ctx.log(`ดูต่อ ${record.ref} ผิดพลาด: ${err instanceof Error ? err.message : String(err)}`)),
    ),
  ).then(() => {});
}

async function resume(ctx: JobContext, config: RunnerConfig, record: RunRecord) {
  const pending = record.pending!;
  const { ref } = record;
  const jobId = pending.jobId;
  if (pending.outcome) {
    ctx.log(`${ref} จบไปแล้วแต่บอร์ดยังไม่รู้ — รายงานต่อ`);
    return reportEnd(ctx, config, { ref, jobId, logPath: pending.logPath, worktree: record.last.worktree }, pending.outcome, true);
  }
  const proc = { pid: pending.pid, sessionId: record.last.sessionId };

  if (!pending.accepted) {
    // The runner before this one went away before it knew whether the board took "started".
    const accepted = await sayStarted(ctx, config, { ref, jobId, pid: pending.pid, last: record.last });
    if (!accepted) return;
  }

  ctx.log(`รับช่วงดู ${ref} ต่อ (pid ${pending.pid})`);
  while (isAlive(proc)) {
    await Promise.race([Bun.sleep(ctx.pollMs), aborted(ctx.stopping)]);
    if (ctx.stopping.aborted) return; // it goes on; the next runner picks it up the same way
  }
  await reportEnd(ctx, config, { ref, jobId, logPath: pending.logPath, worktree: record.last.worktree }, runOutcome(pending.logPath, null));
}

function aborted(signal: AbortSignal): Promise<null> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(null);
    signal.addEventListener("abort", () => resolve(null), { once: true });
  });
}

/**
 * The owner asked the board to stop these runs (job ids from the board's
 * answer to a poll). Stop OpenCode of each one this machine is running; the
 * runner watching it then reports the end as usual. Ids it has no run for are
 * ignored, and hearing the same stop again does nothing once it is stopped.
 * One whose OpenCode is gone already ended on its own: its report says how.
 */
export function stopRuns(ctx: JobContext, config: RunnerConfig, ids: unknown) {
  if (!Array.isArray(ids) || !ids.length) return;
  for (const record of recordsWithPendingRun(ctx.paths, config.board)) {
    const pending = record.pending!;
    if (!ids.includes(pending.jobId) || pending.outcome) continue;
    const proc = { pid: pending.pid, sessionId: record.last.sessionId };
    if (!isAlive(proc)) continue;
    ctx.log(`บอร์ดสั่งหยุด ${record.ref} — หยุด OpenCode ของงานนี้`);
    updatePending(ctx.paths, record.ref, pending.jobId, { stopped: true });
    stopProcess(proc);
  }
}
