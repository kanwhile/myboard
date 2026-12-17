import type { Paths } from "../cli/paths.ts";
import { connectedAgent } from "../cli/connect.ts";
import { clip } from "../core/domain.ts";
import { endedWithin, launch, LaunchError, runOutcome, type Launched, type RunJob } from "../core/launcher.ts";
import { callBoard } from "./client.ts";
import { readRunnerConfig } from "./config.ts";
import { START_TIMEOUT_MS, type RunnerJob } from "./protocol.ts";
import { repoPaths } from "./repos.ts";
import { runLogDir, runRecord, saveRunRecord, updatePending } from "./runs.ts";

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
  /** The runner is stopping: runs go on, this process stops waiting for them. */
  stopping: AbortSignal;
  log(text: string): void;
};

const CODE = /^[A-Z0-9]+(-[A-Z0-9]+)*$/;
const REF = /^[A-Z0-9]+(-[A-Z0-9]+)*-\d+$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const SESSION = /^ses_[A-Za-z0-9]+$/;

/** The job, if it is one this runner will act on; a string says what is wrong with it. */
export function checkJob(value: unknown): RunnerJob | string {
  const v = value as Record<string, any> | null;
  if (!v || typeof v !== "object") return "งานไม่ใช่ object";
  if (typeof v.id !== "string" || !/^[\w-]{1,100}$/.test(v.id)) return "id ของงานไม่ถูกต้อง";
  if (typeof v.project !== "string" || !CODE.test(v.project)) return "รหัสระบบไม่ถูกต้อง";
  if (typeof v.ref !== "string" || v.ref.length > 80 || !REF.test(v.ref)) return "ref ของ Ticket ไม่ถูกต้อง";
  if (typeof v.title !== "string") return "ชื่อ Ticket ไม่ถูกต้อง";
  if (v.branch !== null && (typeof v.branch !== "string" || v.branch.length > 200 || !BRANCH.test(v.branch) || v.branch.includes(".."))) {
    return "ชื่อ branch ไม่ถูกต้อง";
  }
  if (v.previousSessionId !== null && (typeof v.previousSessionId !== "string" || !SESSION.test(v.previousSessionId))) {
    return "session เดิมไม่ถูกต้อง";
  }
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

  // The board waits only so long; past that (or told no) the run must not go on behind its back.
  const giveUpAt = Date.now() + START_TIMEOUT_MS;
  for (let wait = ctx.retryMs; ; wait = Math.min(wait * 2, ctx.retryMs * 6)) {
    const reply = await report("started", { sessionId: run.sessionId, worktree: run.worktree, branch: run.branch });
    if (reply.ok) break;
    if (reply.reason !== "unreachable" || Date.now() + wait > giveUpAt || ctx.stopping.aborted) {
      ctx.log(`บอร์ดไม่รับว่า ${job.ref} เริ่มแล้ว (${reply.message}) — หยุด OpenCode ที่เพิ่งเปิด`);
      kill(run.pid);
      forget();
      return;
    }
    await Bun.sleep(wait);
  }
  updatePending(ctx.paths, job.ref, job.id, { accepted: true });
  ctx.log(`เริ่มรัน ${job.ref} แล้ว — ${run.worktree}`);

  const code = await Promise.race([run.exited, aborted(ctx.stopping)]);
  if (code === null) return; // the runner stops; the run goes on and its record stays pending
  const outcome = runOutcome(run.logPath, code);
  outcome.note = clip(outcome.note, 1000);
  updatePending(ctx.paths, job.ref, job.id, { outcome });
  ctx.log(`${job.ref} จบการรัน${outcome.failed ? " (ไม่สำเร็จ)" : ""}`);

  // Keep telling the board until it has heard (it may be restarting, or the tunnel is down).
  for (let wait = ctx.retryMs; !ctx.stopping.aborted; wait = Math.min(wait * 2, ctx.retryMs * 6)) {
    const reply = await report("ended", outcome);
    if (reply.ok || reply.reason === "refused") return forget();
    await Promise.race([Bun.sleep(wait), aborted(ctx.stopping)]);
  }
}

function aborted(signal: AbortSignal): Promise<null> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(null);
    signal.addEventListener("abort", () => resolve(null), { once: true });
  });
}

/** Stop a run this runner started a moment ago (it is its own process group). */
function kill(pid: number) {
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      // already gone
    }
  }
}
