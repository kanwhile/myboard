import type { Board } from "./board.ts";
import type { AgentDesk } from "./agents.ts";
import type { Inbox, Resolution } from "./inbox.ts";
import type { Machines } from "./machines.ts";
import { BoardError, slugOfRepo, type Ticket } from "./domain.ts";
import { searchPath } from "./launcher.ts";
import { REVIEW_PR, type Tracker } from "./tracker.ts";

/**
 * Board Core — keeps "PR merged" true to GitHub. The board only reads, through
 * the owner's `gh`; merging stays with the owner.
 *
 * - Ticking "รีวิวและ merge PR" is refused while GitHub says the PR is not merged.
 * - A PR merged on GitHub closes its Ticket without a tick.
 *
 * GitHub is asked from the server machine only, also for a repo that another
 * เครื่อง holds. When it cannot be asked (no gh, offline, a PR elsewhere) the owner's tick counts.
 */

export type GithubOptions = {
  /** The gh executable; found on PATH and in the usual folders by default. */
  bin?: string;
  /** How often to look at the PRs of Tickets in review. */
  pollMs?: number;
};

type GithubState = "OPEN" | "CLOSED" | "MERGED";

const LOOKUP_TIMEOUT_MS = 10_000;

export type PrSync = ReturnType<typeof createPrSync>;

export function createPrSync(
  board: Board,
  desk: AgentDesk,
  inbox: Inbox,
  tracker: Tracker,
  machines: Machines,
  options: GithubOptions = {},
) {
  let stopped = false;
  let polling = false;
  const timer = setInterval(() => void poll(), options.pollMs ?? 60_000);
  void poll();

  /** Close a todo as `inbox.resolve` does, after checking a PR approval against GitHub. */
  async function resolve(id: unknown, body: Record<string, unknown>): Promise<Resolution> {
    const request = inbox.get(id);
    const approves =
      request.status === "open" && request.source === REVIEW_PR && (body.changes === undefined || body.changes === "");
    const card = approves && request.ticket ? board.getTicket(request.ticket) : null;
    if (card?.status === "in-review" && card.pr && slugOfPr(card.pr)) {
      const state = await lookup(card.pr.url);
      if (state === "OPEN") {
        throw new BoardError("conflict", `PR #${card.pr.number} ยังไม่ได้ merge — merge ใน GitHub ก่อน แล้วบอร์ดจะปิด ${card.ref} ให้เอง`);
      }
      if (state === "CLOSED") {
        throw new BoardError("conflict", `PR #${card.pr.number} ถูกปิดโดยไม่ได้ merge — กดขอแก้ หรือเปลี่ยนสถานะ ${card.ref} เอง`);
      }
      const result = inbox.resolve(id, body);
      if (!state) {
        desk.recordActivity({ project: card.project, text: `${card.ref}: ตรวจ PR #${card.pr.number} กับ GitHub ไม่ได้ ปิดตามที่เจ้าของติ๊ก` });
      }
      return result;
    }
    return inbox.resolve(id, body);
  }

  async function poll() {
    if (polling || stopped) return;
    polling = true;
    try {
      for (const card of board.listTicketsByStatus("in-review")) {
        if (!card.pr || !(await isOwnPr(card))) continue;
        const state = await lookup(card.pr.url);
        if (stopped) return; // the database may be closed
        if (state === "MERGED") tracker.prMerged(card.ref, card.pr.number);
      }
    } catch (err) {
      if (!stopped) console.error("pr-sync: could not check the PRs in review", err);
    } finally {
      polling = false;
    }
  }

  /**
   * An Agent reports the PR, so without the owner's tick only a PR of the ระบบ's own repo may close a Ticket:
   * the repo link, the origin of the server's `repoPath`, or the repo a registered เครื่อง holds of it (ADR-0007).
   */
  async function isOwnPr(card: Ticket): Promise<boolean> {
    const slug = card.pr && slugOfPr(card.pr);
    if (!slug) return false;
    const project = board.getProject(card.project);
    if (slugOfRepo(project.links.repo) === slug) return true;
    if (machines.machinesFor(project.code).some((m) => m.projects.some((p) => p.code === project.code && p.repo === slug))) return true;
    if (!project.repoPath) return false;
    return slugOfRepo((await output(["git", "-C", project.repoPath, "remote", "get-url", "origin"])) ?? "") === slug;
  }

  async function lookup(url: string): Promise<GithubState | null> {
    const bin = options.bin ?? Bun.which("gh", { PATH: searchPath() });
    if (!bin) return null;
    const state = await output([bin, "pr", "view", url, "--json", "state", "--jq", ".state"]);
    return state === "OPEN" || state === "CLOSED" || state === "MERGED" ? state : null;
  }

  function stop() {
    stopped = true;
    clearInterval(timer);
  }

  return { resolve, stop };
}

/** stdout of a command, or null when it fails. */
async function output(command: string[]): Promise<string | null> {
  try {
    const proc = Bun.spawn(command, {
      env: { ...process.env, PATH: searchPath(), GH_PROMPT_DISABLED: "1" },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      timeout: LOOKUP_TIMEOUT_MS,
    });
    const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    return code === 0 ? out.trim() : null;
  } catch {
    return null;
  }
}

/** `owner/repo` of a github.com PR link whose number is the reported one. */
function slugOfPr(pr: NonNullable<Ticket["pr"]>): string | null {
  const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)\/?$/i.exec(pr.url);
  return m && Number(m[2]) === pr.number ? m[1]!.toLowerCase() : null;
}
