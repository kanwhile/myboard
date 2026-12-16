import { BoardError, type Board } from "./board.ts";
import type { AgentDesk } from "./agents.ts";
import type { Inbox } from "./inbox.ts";
import { TICKET_STATUSES, type Ticket, type TicketStatus } from "./domain.ts";
import type { Agent } from "./agent-domain.ts";
import { REQUEST_TYPE_LABELS } from "./request-domain.ts";

/**
 * Where an Agent may move a Ticket (spec: State machine ของ Ticket).
 * Everything else — approving drafts, answering unclear, re-queueing — is the owner's.
 */
export const AGENT_MOVES: Record<TicketStatus, TicketStatus[]> = {
  draft: [],
  queued: ["in-progress"],
  "in-progress": ["in-review", "unclear"],
  "in-review": ["done"],
  unclear: [],
  done: [],
};

/** `source` of the approve todo filed when a write-confirm Agent asks to close a Ticket. */
const CONFIRM_DONE = "set_card_status:done";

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

  /**
   * `set_card_status`: an Agent moves a Ticket, only along AGENT_MOVES.
   * Picking up (→ in-progress) is refused while the Ticket is blocked.
   * Closing (→ done) is `phase-or-close`: a `write-confirm` token gets an
   * approve todo instead, and the Ticket closes when the owner approves it.
   */
  function setCardStatus(agentId: string, ref: unknown, status: unknown) {
    const agent = desk.getAgent(agentId);
    desk.authorize(agent, "write");
    const card = board.getTicket(requireRef(ref));
    const to = oneOf(status, TICKET_STATUSES, "status");
    if (to === card.status) return { card };
    if (!AGENT_MOVES[card.status].includes(to)) {
      const allowed = AGENT_MOVES[card.status];
      throw new BoardError(
        "conflict",
        `Agent ย้าย ${card.ref} จาก ${card.status} ไป ${to} ไม่ได้` +
          (allowed.length ? ` (ไปได้: ${allowed.join(", ")})` : " — รอเจ้าของจัดการ"),
      );
    }
    if (to === "in-progress" && card.blocked) {
      const waiting = card.blockedBy.filter((r) => board.getTicket(r).status !== "done");
      throw new BoardError("conflict", `${card.ref} ยังถูกบล็อก — รอ ${waiting.join(", ")} เสร็จก่อน`);
    }
    if (to === "done" && needsConfirmation(agent)) {
      const confirmation = inbox.requestConfirmation(agent.id, {
        project: card.project,
        ticket: card.ref,
        title: `ยืนยันปิด ${card.ref} ${card.title}`,
        detail: `${agent.name} ขอย้าย ${card.ref} เป็น done — token นี้ปิดงานได้เมื่อเจ้าของยืนยันเท่านั้น`,
        source: CONFIRM_DONE,
      });
      return { card, confirmation };
    }

    const patch: { status: typeof to; by?: string } = { status: to };
    if (to === "in-progress" && !card.by) patch.by = agent.name;
    const moved = board.updateTicket(card.ref, patch, agent.name);
    desk.logProgress(agent.id, card.project, `${card.ref} ${card.status} → ${to}`);
    if (to === "in-progress") desk.setWorkState(agent.id, "working", `${card.ref} ${card.title}`);
    return { card: board.getTicket(moved.ref) };
  }

  /** `phase-or-close` is allowed outright, needs the owner, or is refused (read-only, checked earlier). */
  function needsConfirmation(agent: Agent): boolean {
    try {
      desk.authorize(agent, "phase-or-close");
      return false;
    } catch (err) {
      if (err instanceof BoardError && err.kind === "forbidden" && agent.scope === "write-confirm") return true;
      throw err;
    }
  }

  // The owner approved a close the Agent asked for.
  inbox.onResolved((request) => {
    if (request.source !== CONFIRM_DONE || !request.ticket) return;
    if (request.answer !== REQUEST_TYPE_LABELS.approve.done) return; // asked for changes instead
    if (board.getTicket(request.ticket).status === "in-review") {
      board.updateTicket(request.ticket, { status: "done" }, "owner");
    }
  });

  return { listCards, getCard, setCardStatus };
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
