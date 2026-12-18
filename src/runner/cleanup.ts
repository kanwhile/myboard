import type { Paths } from "../cli/paths.ts";
import type { CleanupReport } from "../core/runner-protocol.ts";
import { removeWorktree } from "../core/worktree-cleanup.ts";
import { callBoard } from "./client.ts";
import { readRunnerConfig } from "./config.ts";
import { REF } from "./jobs.ts";
import { repoPaths } from "./repos.ts";
import { forgetRunRecord, runRecord } from "./runs.ts";

/**
 * Worktrees of merged Tickets on this machine (ticket 20). The board names the
 * Tickets (refs only); the worktree comes from this machine's own record of the
 * Ticket and the repo from its own config, never from the board. Removing it is
 * the same code the board uses for its own runs. A Ticket whose record is gone
 * from here once the board has the report starts afresh if it is ever run again.
 */

/** One round: ask which Tickets are due, deal with each, tell the board. Never throws. */
export async function cleanUp(paths: Paths, log: (text: string) => void): Promise<void> {
  const config = readRunnerConfig(paths);
  if (!config) return;
  const due = await callBoard<{ refs: unknown }>(config, "/api/runner/cleanup", { method: "GET" });
  if (!due.ok || !Array.isArray(due.data.refs)) return;
  for (const ref of due.data.refs) {
    if (typeof ref !== "string" || ref.length > 80 || !REF.test(ref)) continue;
    const record = runRecord(paths, config.board, ref);
    if (record?.pending) continue; // still running, or its end not told yet: a later round
    let report: CleanupReport;
    if (!record) report = { outcome: "none" };
    else {
      const repo = repoPaths(config)[record.project];
      report = repo
        ? await removeWorktree(repo, record.last.worktree)
        : { outcome: "kept", reason: `เครื่องนี้ไม่ได้ตั้ง repo ของระบบ ${record.project} แล้ว` };
    }
    if (report.outcome === "removed") log(`ลบ worktree ของ ${ref} แล้ว — ${record!.last.worktree}`);
    if (report.outcome === "kept") log(`ไม่ได้ลบ worktree ของ ${ref}: ${report.reason}`);
    const told = await callBoard(config, `/api/runner/cleanup/${encodeURIComponent(ref)}`, { body: report });
    // Not told: the board asks again next round, and a worktree removed by now is reported `gone`.
    if (!told.ok && told.reason !== "refused") continue;
    if (report.outcome === "removed" || report.outcome === "gone") forgetRunRecord(paths, config.board, ref);
  }
}
