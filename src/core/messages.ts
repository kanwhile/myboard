import type { Database } from "bun:sqlite";
import { BoardError, type Board } from "./board.ts";
import type { AgentDesk } from "./agents.ts";
import type { Agent, AgentKind } from "./agent-domain.ts";
import { requireText } from "./domain.ts";
import { rejectUnknownKeys, type Inbox } from "./inbox.ts";

/**
 * Board Core — ข้อความถึง Agent (redesign ticket 14). The owner leaves a note
 * for an Agent on a todo or a Ticket. The board keeps it, logs it in the
 * ระบบ's Activity and publishes `message.sent`, which the waker turns into a
 * wake-up. The Agent reads it with the MCP tool `get_messages`.
 *
 * A todo's message goes to the Agent that filed the todo. A Ticket's goes to
 * the Agent that holds the Ticket (`board.ticketAgent`); with no such Agent it
 * waits on the Ticket for whoever picks it up. A revoked Agent is never woken.
 */

export type AgentMessage = {
  id: number;
  text: string;
  project: string | null;
  /** Ticket ref, or null. */
  ticket: string | null;
  /** Todo id, or null for a message on a Ticket. */
  request: number | null;
  /** Who it is for, or null when nobody works on the Ticket yet. */
  agent: { id: string; name: string; kind: AgentKind } | null;
  createdAt: string;
};

type MessageRow = {
  id: number;
  agent_id: string | null;
  agent_name: string | null;
  agent_kind: AgentKind | null;
  project_code: string | null;
  ticket_ref: string | null;
  request_id: number | null;
  text: string;
  created_at: string;
};

const MAX_TEXT = 2000;
const LIST_LIMIT = 50;

export type Messages = ReturnType<typeof createMessages>;

export function createMessages(db: Database, board: Board, desk: AgentDesk, inbox: Inbox, now: () => Date = () => new Date()) {
  /** `POST /api/requests/:id/messages`: to the Agent that filed the todo. */
  function toTodo(id: unknown, body: Record<string, unknown>): AgentMessage {
    const request = inbox.get(id);
    const text = readText(body);
    if (!request.agent) throw new BoardError("conflict", `todo ${request.id} คุณจดเอง ไม่มี Agent ให้ฝากถึง`);
    let agent: Agent;
    try {
      agent = desk.getAgent(request.agent.id);
    } catch {
      throw new BoardError("conflict", `${request.agent.name} ถูกถอดออกจากบอร์ดแล้ว`);
    }
    return send({ agent, project: request.project, ticket: request.ticket, request: request.id, text, about: `todo #${request.id}` });
  }

  /**
   * `POST /api/tickets/:ref/messages`: to the Agent that holds the Ticket (the
   * last one that wrote on it through the tracker). The name in ผู้ทำ is free
   * text and proves nothing, so with no such Agent, or a revoked one, the
   * message waits on the Ticket and nobody is woken; `notice` tells the owner.
   */
  function toTicket(ref: unknown, body: Record<string, unknown>): { message: AgentMessage; notice: string | null } {
    const ticket = board.getTicket(requireText(ref, "ref", 40).toUpperCase());
    const text = readText(body);
    const holderId = board.ticketAgent(ticket.ref);
    let agent: Agent | null = null;
    let notice: string | null = null;
    const waits = "ข้อความรออยู่ที่ Ticket ไม่ได้ปลุก Agent ใคร — Agent ที่หยิบงานนี้จะอ่านได้ด้วย get_messages";
    if (!holderId) notice = `ยังไม่มี Agent ที่บอร์ดรู้ว่าทำ ${ticket.ref} — ${waits}`;
    else {
      try {
        agent = desk.getAgent(holderId); // revoked Agents are not found
      } catch {
        notice = `Agent ที่ทำ ${ticket.ref} ถูกถอดออกจากบอร์ดแล้ว — ${waits}`;
      }
    }
    if (agent && !agent.dispatch) notice = `${agent.name} ไม่มีคำสั่งปลุก — จะเห็นข้อความเมื่อเรียก get_messages เอง`;
    const message = send({ agent, project: ticket.project, ticket: ticket.ref, request: null, text, about: ticket.ref });
    return { message, notice };
  }

  /**
   * `get_messages`: messages to this Agent, never another's. With `ticket`,
   * only that Ticket's: those to this Agent, and those waiting on the Ticket
   * for nobody yet — while this Agent holds the Ticket or nobody does.
   * Oldest first, the latest 50.
   */
  function listFor(agentId: string, args: Record<string, unknown>): AgentMessage[] {
    rejectUnknownKeys(args, ["ticket"], "get_messages");
    if (args.ticket === undefined || args.ticket === null || args.ticket === "") {
      return rows(db.query(`${SELECT} WHERE m.agent_id = ? ORDER BY m.id DESC LIMIT ${LIST_LIMIT}`).all(agentId));
    }
    const ref = board.getTicket(requireText(args.ticket, "ticket", 40).toUpperCase()).ref;
    const holder = board.ticketAgent(ref);
    const waiting = holder === null || holder === agentId;
    return rows(
      db
        .query(
          `${SELECT} WHERE m.ticket_ref = ? AND (m.agent_id = ? OR (? AND m.agent_id IS NULL))
           ORDER BY m.id DESC LIMIT ${LIST_LIMIT}`,
        )
        .all(ref, agentId, waiting ? 1 : 0),
    );
  }

  const rows = (found: unknown[]) => (found as MessageRow[]).map(toMessage).reverse();

  function readText(body: Record<string, unknown>): string {
    rejectUnknownKeys(body, ["text"], "ข้อความ");
    return requireText(body.text, "text", MAX_TEXT);
  }

  function send(m: {
    agent: Agent | null;
    project: string | null;
    ticket: string | null;
    request: number | null;
    text: string;
    about: string;
  }): AgentMessage {
    const result = db
      .query(
        `INSERT INTO messages (agent_id, project_code, ticket_ref, request_id, text, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(m.agent?.id ?? null, m.project, m.ticket, m.request, m.text, now().toISOString());
    const message = get(Number(result.lastInsertRowid));
    desk.recordActivity({ actor: "me", project: m.project, text: `ฝากถึง ${m.agent?.name ?? "Agent"} เรื่อง ${m.about}: ${m.text}` });
    board.changes.publish({ type: "message.sent", project: m.project, data: message });
    return message;
  }

  function get(id: number): AgentMessage {
    return toMessage(db.query(`${SELECT} WHERE m.id = ?`).get(id) as MessageRow);
  }

  return { toTodo, toTicket, listFor };
}

const SELECT = `
  SELECT m.*, g.name AS agent_name, g.kind AS agent_kind
  FROM messages m LEFT JOIN agents g ON g.id = m.agent_id`;

function toMessage(row: MessageRow): AgentMessage {
  return {
    id: row.id,
    text: row.text,
    project: row.project_code,
    ticket: row.ticket_ref,
    request: row.request_id,
    agent: row.agent_id ? { id: row.agent_id, name: row.agent_name ?? "Agent", kind: row.agent_kind ?? "custom" } : null,
    createdAt: row.created_at,
  };
}
