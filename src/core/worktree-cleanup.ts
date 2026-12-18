import { existsSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { clip } from "./domain.ts";
import { git, WORKTREES } from "./launcher.ts";

/**
 * Removing a Ticket's worktree once its PR is merged (ticket 20). Like the
 * launcher it knows no database and no board: the board calls it for runs on
 * the server machine, and a machine's runner for its own runs.
 *
 * The caller names a worktree a run used; it is removed only when it lies under
 * `<repo>/.claude/worktrees/` (where the board and pick-task make them) and git
 * lists it as one of the repo's — and never with work that would be lost:
 * nothing uncommitted or untracked, and HEAD on a branch of origin. Never `--force`.
 * The local branch goes with it when its tip is on origin too.
 */

export type Cleanup =
  /** Removed; `branch` = the local branch that went with it. */
  | { outcome: "removed"; branch: string | null }
  /** Not there any more (removed by hand, or by an earlier try whose report got lost). */
  | { outcome: "gone" }
  /** Left as it is; `reason` is ready to show the owner. */
  | { outcome: "kept"; reason: string };

export async function removeWorktree(repo: string, worktree: string): Promise<Cleanup> {
  const kept = (reason: string): Cleanup => ({ outcome: "kept", reason });
  if (!existsSync(worktree)) return { outcome: "gone" };
  if (!existsSync(repo)) return kept("ไม่พบ repo ของระบบนี้ในเครื่อง");

  const real = realpathSync(worktree);
  const under = relative(join(realpathSync(repo), WORKTREES), real);
  if (!under || under.startsWith("..") || isAbsolute(under)) {
    return kept(`อยู่นอก ${WORKTREES} ของ repo — บอร์ดไม่ได้สร้างไว้ จึงไม่ลบ`);
  }
  const listed = (await git(repo, ["worktree", "list", "--porcelain"])).out
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length));
  if (!listed.some((path) => existsSync(path) && realpathSync(path) === real)) return kept("ไม่ใช่ worktree ของ repo นี้");

  const status = await git(real, ["status", "--porcelain", "--untracked-files=all"]);
  if (!status.ok) return kept(`อ่านสถานะ git ไม่ได้: ${clip(status.err, 200)}`);
  if (status.out) return kept("มีไฟล์ที่ยังไม่ได้ commit");
  if (!(await onOrigin(real, "HEAD"))) return kept("มี commit ที่ยังไม่อยู่บน origin");

  const branch = (await git(real, ["branch", "--show-current"])).out;
  const removed = await git(repo, ["worktree", "remove", real]);
  if (!removed.ok) return kept(`git worktree remove ไม่สำเร็จ: ${clip(removed.err, 200)}`);

  // The tip was HEAD of the worktree, on origin; `-d` would refuse after a squash merge.
  const dropped = branch && (await onOrigin(repo, `refs/heads/${branch}`)) && (await git(repo, ["branch", "-D", branch])).ok;
  return { outcome: "removed", branch: dropped ? branch : null };
}

/**
 * A branch of origin, as last fetched or pushed here, holds this commit. A
 * tracking ref left behind after GitHub deleted a merged branch still counts:
 * the commit was pushed (and stays on the PR); a commit made after that push is not held.
 */
async function onOrigin(cwd: string, rev: string): Promise<boolean> {
  const found = await git(cwd, ["for-each-ref", "--contains", rev, "--format=%(refname)", "refs/remotes/origin/"]);
  return found.ok && found.out !== "";
}
