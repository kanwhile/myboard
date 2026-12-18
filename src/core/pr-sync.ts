import type { Board } from "./board.ts";
import type { AgentDesk } from "./agents.ts";
import type { Inbox, Resolution } from "./inbox.ts";
import type { Machines } from "./machines.ts";
import { BoardError, slugOfRepo, type CiState, type Ticket, type TicketStatus } from "./domain.ts";
import { searchPath } from "./launcher.ts";
import { REVIEW_PR, type Tracker } from "./tracker.ts";

/**
 * Board Core — keeps "PR merged" true to GitHub. The board only reads, through
 * the owner's `gh`; merging stays with the owner.
 *
 * - Ticking "รีวิวและ merge PR" is refused while GitHub says the PR is not merged.
 * - A PR merged on GitHub closes its Ticket without a tick.
 *
 * - The CI of a Ticket's open PR follows GitHub while the Ticket is being worked on or
 *   reviewed, and is read right away when pick-task reports the `ci` step.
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

/** Tickets whose PR may still change CI. */
const CI_WATCHED: TicketStatus[] = ["in-progress", "unclear", "in-review"];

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

  /**
   * `<ref>#<pr>` already read for the `ci` step, so the board's own write does
   * not ask again. A Ticket's key goes once it leaves the `ci` step, its PR is
   * merged, it is no longer in progress or in review, or it is deleted.
   */
  const readAtCiStep = new Set<string>();
  const unsubscribe = board.changes.subscribe((change) => {
    if (change.type !== "ticket.updated" && change.type !== "pr.opened" && change.type !== "ticket.deleted") return;
    const card = change.data as Ticket;
    const working = change.type !== "ticket.deleted" && (card.status === "in-progress" || card.status === "in-review");
    const key = working && card.step === "ci" && card.pr && card.pr.state !== "MERGED" ? `${card.ref}#${card.pr.number}` : null;
    for (const k of readAtCiStep) if (k.startsWith(`${card.ref}#`) && k !== key) readAtCiStep.delete(k);
    if (!key || readAtCiStep.has(key)) return;
    readAtCiStep.add(key);
    void readCi(card).catch((err) => {
      if (!stopped) console.error(`pr-sync: could not read the CI of ${card.ref}`, err);
    });
  });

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
      for (const status of CI_WATCHED) {
        for (const card of board.listTicketsByStatus(status)) {
          await readCi(card);
          if (stopped) return;
        }
      }
    } catch (err) {
      if (!stopped) console.error("pr-sync: could not check the PRs in review", err);
    } finally {
      polling = false;
    }
  }

  /**
   * Store what GitHub says of the CI of the Ticket's open PR; a failed lookup keeps the last answer.
   * Asks gh only of a PR whose state the poll would read: one of the ระบบ's own repo.
   */
  async function readCi(card: Ticket) {
    if (!card.pr || card.pr.state === "MERGED" || !(await isOwnPr(card))) return;
    const ci = await lookupCi(card.pr.url);
    if (stopped || !ci) return;
    const now = board.getTicket(card.ref);
    if (now.pr?.number === card.pr.number && now.ci !== ci) board.recordTicketCi(card.ref, ci);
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

  async function lookupCi(url: string): Promise<CiState | null> {
    const bin = options.bin ?? Bun.which("gh", { PATH: searchPath() });
    if (!bin) return null;
    const json = await output([bin, "pr", "view", url, "--json", "statusCheckRollup"]);
    if (!json) return null;
    try {
      return ciOfRollup(JSON.parse(json).statusCheckRollup);
    } catch {
      return null;
    }
  }

  function stop() {
    stopped = true;
    unsubscribe();
    clearInterval(timer);
  }

  return { resolve, stop };
}

/** GitHub check conclusions and status states that fail a PR's CI. */
const FAILED = new Set(["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"]);

/**
 * One CI state from `statusCheckRollup`, which mixes check runs (`status` + `conclusion`)
 * and commit statuses (`state`). Any failure wins, then anything unfinished.
 */
function ciOfRollup(rollup: unknown): CiState | null {
  if (!Array.isArray(rollup)) return null;
  if (rollup.length === 0) return "none";
  let pending = false;
  for (const item of rollup as { __typename?: string; status?: string; conclusion?: string; state?: string }[]) {
    const result = item.__typename === "StatusContext" ? item.state : item.status === "COMPLETED" ? item.conclusion : "PENDING";
    if (FAILED.has(result ?? "")) return "fail";
    if (result === "PENDING" || result === "EXPECTED" || !result) pending = true;
  }
  return pending ? "pending" : "pass";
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
