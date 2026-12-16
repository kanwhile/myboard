import { BoardError, type Board } from "./board.ts";
import type { AgentDesk } from "./agents.ts";
import type { Inbox } from "./inbox.ts";
import { TICKET_STATUSES, type Ticket } from "./domain.ts";

/**
 * Board Core — the `devboard` tracker of /run-task-queue and /pick-task:
 * read the queue, read a card, move it through the Agent state machine,
 * and record what pick-task reports (branch, worktree, tab, step, PR).
 */

export type Tracker = ReturnType<typeof createTracker>;

export function createTracker(board: Board, desk: AgentDesk, inbox: Inbox) {
  /** `list_cards`: Tickets in one status. The queue leaves out Tickets still blocked. */
  function listCards(status: unknown, project?: unknown): Ticket[] {
    const s = oneOf(status, TICKET_STATUSES, "status");
    const code = project === undefined || project === null || project === "" ? null : String(project);
    const cards = board.listTicketsByStatus(s, code);
    return s === "queued" ? cards.filter((t) => !t.blocked) : cards;
  }

  /**
   * `get_card`: the Ticket plus what pick-task needs around it for task.md —
   * where the ระบบ lives, its ขั้นถัดไป, and the state of each blocker.
   */
  function getCard(ref: unknown) {
    const card = board.getTicket(requireRef(ref));
    const project = board.getProject(card.project);
    return {
      card,
      project: { code: project.code, name: project.name, repo: project.links.repo, nextFocus: project.nextFocus },
      blockedBy: card.blockedBy.map((r) => {
        const t = board.getTicket(r);
        return { ref: t.ref, title: t.title, status: t.status };
      }),
    };
  }

  return { listCards, getCard };
}

function requireRef(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") throw new BoardError("invalid", "ต้องระบุ ref ของ Ticket เช่น PAY-GW-6");
  return value.trim().toUpperCase();
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new BoardError("invalid", `${field} ต้องเป็นหนึ่งใน: ${allowed.join(", ")}`);
  }
  return value as T;
}
