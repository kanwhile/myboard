import type { Database } from "bun:sqlite";
import { BoardError, clip, type Board, type ProjectInput } from "./board.ts";
import type { AgentDesk } from "./agents.ts";
import type { AgentKind } from "./agent-domain.ts";
import { optionalText, requireText, type Ticket } from "./domain.ts";
import type { Plan, PlanStatus } from "./plan-domain.ts";
import type { TicketInput } from "./tickets.ts";

/**
 * Board Core — แผน (Plan). A planner Agent (OpenBot) sends a plan with
 * `create_plan`; its Tickets arrive as drafts, which never reach the queue
 * until the owner approves them. The owner can edit, reorder and remove
 * drafts, approve all or some, or send the plan back with a comment, which
 * the Agent answers with `revise_plan`.
 */

export type PlanInput = Record<string, unknown>;

type PlanRow = {
  id: number;
  project_code: string;
  agent_id: string | null;
  agent_name: string | null;
  agent_kind: AgentKind | null;
  title: string;
  note: string;
  status: "pending" | "revising";
  feedback: string;
  round: number;
  new_project: number;
  created_at: string;
  updated_at: string;
};

/** A Ticket as a planner sends it. A number in blockedBy is the 1-based position of an earlier Ticket in the same call. */
type PlannedTicket = TicketInput & { ref?: string; blockedByIndex: number[] };

const MAX_TICKETS = 50;
/** Sprint Board fields a planner may set; checked by the Ticket rules. `assignee` is the Ticket's `by`. */
const FIELD_KEYS = ["sprint", "uatRelease", "prodRelease", "severity", "type"] as const;
const MAX_TITLE = 200;
const MAX_TEXT = 4000;
const TICKET_KEYS = ["title", "detail", "ac", "priority", "blockedBy", ...FIELD_KEYS, "assignee"];
const NEW_PROJECT_KEYS = ["code", "name", "category", "nextFocus", "stack", "targetDate"];

const SELECT = `
  SELECT p.*, g.name AS agent_name, g.kind AS agent_kind
  FROM plans p LEFT JOIN agents g ON g.id = p.agent_id`;

export type Plans = ReturnType<typeof createPlans>;

export function createPlans(db: Database, board: Board, desk: AgentDesk, now: () => Date = () => new Date()) {
  function planTickets(planId: number): Ticket[] {
    const rows = db.query("SELECT ref FROM tickets WHERE plan_id = ? ORDER BY plan_order, id").all(planId) as {
      ref: string;
    }[];
    return rows.map((r) => board.getTicket(r.ref));
  }

  function toPlan(row: PlanRow): Plan {
    const tickets = planTickets(row.id);
    const drafts = tickets.filter((t) => t.status === "draft").length;
    const status: PlanStatus = row.status === "pending" && drafts === 0 ? "closed" : row.status;
    return {
      id: row.id,
      project: row.project_code,
      title: row.title,
      note: row.note,
      status,
      round: row.round,
      feedback: row.feedback,
      newProject: row.new_project === 1,
      agent: row.agent_id ? { id: row.agent_id, name: row.agent_name ?? "Agent", kind: row.agent_kind ?? "custom" } : null,
      tickets,
      drafts,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function get(id: unknown): Plan {
    const n = typeof id === "string" ? Number(id) : id;
    if (typeof n !== "number" || !Number.isInteger(n)) throw new BoardError("invalid", "planId ต้องเป็นตัวเลข");
    const row = db.query(`${SELECT} WHERE p.id = ?`).get(n) as PlanRow | null;
    if (!row) throw new BoardError("not-found", `ไม่พบแผน ${n}`);
    return toPlan(row);
  }

  /** Plans that still need someone: pending with drafts (owner) or revising (Agent). Oldest first. */
  function listOpen(filter: { project?: string | null } = {}): Plan[] {
    const rows = (
      filter.project
        ? db.query(`${SELECT} WHERE p.project_code = ? ORDER BY p.id`).all(filter.project.trim().toUpperCase())
        : db.query(`${SELECT} ORDER BY p.id`).all()
    ) as PlanRow[];
    return rows.map(toPlan).filter((p) => p.status !== "closed");
  }

  function touch(id: number, columns: Record<string, string | number> = {}) {
    const all = { ...columns, updated_at: now().toISOString() };
    const names = Object.keys(all);
    db.query(`UPDATE plans SET ${names.map((n) => `${n} = $${n}`).join(", ")} WHERE id = $id`).run({ ...all, id });
  }

  function publish(type: string, plan: Plan, toast?: string): Plan {
    board.changes.publish({ type, project: plan.project, data: plan, ...(toast ? { toast } : {}) });
    return plan;
  }

  /** `create_plan`: a planner sends a plan for an existing ระบบ or a new one (เฟส Idea). */
  function createPlan(agentId: string, input: PlanInput): Plan {
    const agent = desk.getAgent(agentId);
    desk.authorize(agent, "write");
    rejectUnknownKeys(input, ["project", "newProject", "title", "note", "tickets"], "แผน");
    const title = requireText(input.title, "title", MAX_TITLE);
    const note = optionalText(input.note, "note", MAX_TEXT);
    const tickets = normalizeTickets(input.tickets, { allowRef: false, min: 1 });
    if ((input.project === undefined) === (input.newProject === undefined)) {
      throw new BoardError("invalid", "ระบุ project (ระบบที่มีอยู่) หรือ newProject (ระบบใหม่) อย่างใดอย่างหนึ่ง");
    }

    const plan = db.transaction(() => {
      let code: string;
      if (input.newProject !== undefined) {
        code = board.createProject({ ...normalizeNewProject(input.newProject), phase: "Idea / Scoping" }).code;
      } else {
        code = board.getProject(requireText(input.project, "project", 32)).code;
      }
      const stamp = now().toISOString();
      const { lastInsertRowid } = db
        .query(
          `INSERT INTO plans (project_code, agent_id, title, note, new_project, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(code, agent.id, title, note, input.newProject !== undefined ? 1 : 0, stamp, stamp);
      const id = Number(lastInsertRowid);
      addDrafts(id, code, agent.name, tickets);
      return get(id);
    })();
    desk.logProgress(agent.id, plan.project, `ส่งแผน "${clip(title)}" ${tickets.length} Tickets รอตรวจ`);
    return publish("plan.submitted", plan, `${agent.name} ส่งแผน: ${title} (${tickets.length} Tickets)`);
  }

  /**
   * `revise_plan`: answer the owner's comment. A Ticket with `ref` updates that
   * draft; one without adds a draft. `replace: true` drops drafts not listed.
   * The plan goes back to รอตรวจ.
   */
  function revisePlan(agentId: string, input: PlanInput): Plan {
    const agent = desk.getAgent(agentId);
    desk.authorize(agent, "write");
    rejectUnknownKeys(input, ["planId", "title", "note", "tickets", "replace"], "revise_plan");
    const plan = get(input.planId);
    if (plan.status === "closed") throw new BoardError("conflict", `แผน ${plan.id} ปิดแล้ว (ไม่มี draft เหลือ) — ส่งแผนใหม่ด้วย create_plan`);
    if (input.replace !== undefined && typeof input.replace !== "boolean") {
      throw new BoardError("invalid", "replace ต้องเป็น true/false");
    }
    const tickets = normalizeTickets(input.tickets, { allowRef: true, min: 0 });
    const draftRefs = new Set(plan.tickets.filter((t) => t.status === "draft").map((t) => t.ref));
    for (const t of tickets) {
      if (t.ref !== undefined && !draftRefs.has(t.ref)) {
        throw new BoardError("invalid", `${t.ref} ไม่ใช่ draft ของแผน ${plan.id}`);
      }
    }
    const columns: Record<string, string | number> = { status: "pending" };
    // Answering the owner's send-back starts the next รอบ; an unasked revision stays in this one.
    if (plan.status === "revising") columns.round = plan.round + 1;
    if (input.title !== undefined) columns.title = requireText(input.title, "title", MAX_TITLE);
    if (input.note !== undefined) columns.note = optionalText(input.note, "note", MAX_TEXT);

    const revised = db.transaction(() => {
      const kept = new Set(tickets.flatMap((t) => (t.ref ? [t.ref] : [])));
      if (input.replace === true) {
        for (const ref of draftRefs) if (!kept.has(ref)) board.deleteDraftTicket(ref, agent.name);
      }
      const refs: string[] = [];
      for (const t of tickets) {
        const fields: TicketInput = { title: t.title };
        if (t.blockedBy !== undefined) {
          fields.blockedBy = [...t.blockedBy, ...t.blockedByIndex.map((i) => refs[i - 1]!)];
        }
        if (t.detail !== undefined) fields.detail = t.detail;
        if (t.ac !== undefined) fields.ac = t.ac;
        if (t.priority !== undefined) fields.priority = t.priority;
        for (const key of FIELD_KEYS) if (t[key] !== undefined) Object.assign(fields, { [key]: t[key] });
        if (t.by !== undefined) fields.by = t.by;
        const ticket = t.ref
          ? board.updateTicket(t.ref, fields, agent.name)
          : board.createTicket(plan.project, { ...fields, status: "draft" }, agent.name, plan.id);
        refs.push(ticket.ref);
      }
      touch(plan.id, columns);
      return get(plan.id);
    })();
    desk.logProgress(agent.id, revised.project, `ส่งแผนฉบับแก้ "${clip(revised.title)}" ${revised.drafts} Tickets รอตรวจ`);
    return publish("plan.submitted", revised, `${agent.name} ส่งแผนฉบับแก้: ${revised.title}`);
  }

  function addDrafts(planId: number, code: string, by: string, tickets: PlannedTicket[]) {
    const refs: string[] = [];
    for (const t of tickets) {
      const blockedBy = [...(t.blockedBy ?? []), ...t.blockedByIndex.map((i) => refs[i - 1]!)];
      const { blockedByIndex: _, ref: __, ...fields } = t;
      refs.push(board.createTicket(code, { ...fields, blockedBy, status: "draft" }, by, planId).ref);
    }
  }

  /** The owner approves all drafts (no `refs`) or the chosen ones; they enter the queue in plan order. */
  function approve(id: unknown, body: Record<string, unknown>): Plan {
    rejectUnknownKeys(body, ["refs"], "การอนุมัติ");
    const plan = get(id);
    const drafts = plan.tickets.filter((t) => t.status === "draft");
    let chosen = drafts;
    if (body.refs !== undefined) {
      const refs = refList(body.refs);
      if (refs.length === 0) throw new BoardError("invalid", "เลือก Ticket ที่จะอนุมัติอย่างน้อย 1 ใบ");
      for (const ref of refs) {
        if (!drafts.some((t) => t.ref === ref)) throw new BoardError("invalid", `${ref} ไม่ใช่ draft ของแผน ${plan.id}`);
      }
      chosen = drafts.filter((t) => refs.includes(t.ref));
    }
    if (chosen.length === 0) throw new BoardError("conflict", `แผน ${plan.id} ไม่มี draft ให้อนุมัติ`);
    db.transaction(() => {
      for (const t of chosen) board.updateTicket(t.ref, { status: "queued" });
      touch(plan.id);
    })();
    desk.recordActivity({
      project: plan.project,
      text: `อนุมัติแผน "${clip(plan.title)}" ${chosen.length} Tickets เข้าคิว: ${chosen.map((t) => t.ref).join(", ")}`,
    });
    return publish("plan.updated", get(plan.id));
  }

  /**
   * The owner sends the plan back with a comment. The Agent reads it with
   * `get_plan` and answers with `revise_plan`.
   * The `plan.revising` change wakes the plan's Agent through its dispatch
   * (`src/core/waker.ts`).
   */
  function sendBack(id: unknown, body: Record<string, unknown>): Plan {
    rejectUnknownKeys(body, ["comment"], "ความเห็น");
    const comment = requireText(body.comment, "comment", MAX_TEXT);
    const plan = get(id);
    if (plan.status === "closed") throw new BoardError("conflict", `แผน ${plan.id} ปิดแล้ว`);
    touch(plan.id, { status: "revising", feedback: comment });
    const who = plan.agent?.name ?? "Agent";
    desk.recordActivity({ project: plan.project, text: `ส่งแผน "${clip(plan.title)}" กลับให้ ${who} แก้: ${clip(comment)}` });
    return publish("plan.revising", get(plan.id));
  }

  /** The owner reorders the drafts: `refs` lists every draft of the plan in the new order. */
  function reorder(id: unknown, body: Record<string, unknown>): Plan {
    rejectUnknownKeys(body, ["refs"], "ลำดับ");
    const plan = get(id);
    const refs = refList(body.refs);
    const drafts = plan.tickets.filter((t) => t.status === "draft").map((t) => t.ref);
    if (refs.length !== drafts.length || drafts.some((r) => !refs.includes(r))) {
      throw new BoardError("invalid", `refs ต้องเป็น draft ทุกใบของแผน ${plan.id}: ${drafts.join(", ")}`);
    }
    // Drafts take the slots they already hold, in the new order; approved Tickets stay put.
    const slots = (
      db
        .query(`SELECT plan_order FROM tickets WHERE plan_id = ? AND status = 'draft' ORDER BY plan_order, id`)
        .all(plan.id) as { plan_order: number }[]
    ).map((r) => r.plan_order);
    db.transaction(() => {
      refs.forEach((ref, i) => db.query("UPDATE tickets SET plan_order = ? WHERE ref = ?").run(slots[i]!, ref));
      touch(plan.id);
    })();
    return publish("plan.updated", get(plan.id));
  }

  /** The owner removes one draft from the plan. */
  function removeTicket(id: unknown, ref: string): Plan {
    const plan = get(id);
    const ticket = plan.tickets.find((t) => t.ref === ref.trim().toUpperCase());
    if (!ticket) throw new BoardError("not-found", `${ref} ไม่ได้อยู่ในแผน ${plan.id}`);
    board.deleteDraftTicket(ticket.ref);
    touch(plan.id);
    return publish("plan.updated", get(plan.id));
  }

  return { get, listOpen, createPlan, revisePlan, approve, sendBack, reorder, removeTicket };
}

function normalizeTickets(value: unknown, opts: { allowRef: boolean; min: number }): PlannedTicket[] {
  if (!Array.isArray(value)) throw new BoardError("invalid", "tickets ต้องเป็นรายการ");
  if (value.length < opts.min) throw new BoardError("invalid", `tickets ต้องมีอย่างน้อย ${opts.min} ใบ`);
  if (value.length > MAX_TICKETS) throw new BoardError("invalid", `แผนหนึ่งมีได้ไม่เกิน ${MAX_TICKETS} Tickets`);
  return value.map((item, i): PlannedTicket => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new BoardError("invalid", `tickets[${i}] ต้องเป็น object`);
    }
    const t = item as Record<string, unknown>;
    rejectUnknownKeys(t, opts.allowRef ? [...TICKET_KEYS, "ref"] : TICKET_KEYS, `tickets[${i}]`);
    const out: PlannedTicket = { title: requireText(t.title, `tickets[${i}].title`, MAX_TITLE), blockedByIndex: [] };
    if (t.ref !== undefined) out.ref = requireText(t.ref, `tickets[${i}].ref`, 40).toUpperCase();
    if (t.detail !== undefined) out.detail = optionalText(t.detail, `tickets[${i}].detail`, MAX_TEXT);
    if (t.ac !== undefined) out.ac = t.ac as TicketInput["ac"];
    if (t.priority !== undefined) out.priority = t.priority as TicketInput["priority"];
    for (const key of FIELD_KEYS) if (t[key] !== undefined) Object.assign(out, { [key]: t[key] });
    if (t.assignee !== undefined) out.by = t.assignee === null ? "" : optionalText(t.assignee, `tickets[${i}].assignee`, 200);
    if (t.blockedBy !== undefined) {
      if (!Array.isArray(t.blockedBy)) throw new BoardError("invalid", `tickets[${i}].blockedBy ต้องเป็นรายการ`);
      const refs: string[] = [];
      for (const b of t.blockedBy) {
        if (typeof b === "number") {
          if (!Number.isInteger(b) || b < 1 || b > i) {
            throw new BoardError("invalid", `tickets[${i}].blockedBy: ${b} ต้องเป็นลำดับ (เริ่มที่ 1) ของ Ticket ก่อนหน้าในแผนเดียวกัน`);
          }
          out.blockedByIndex.push(b);
        } else if (typeof b === "string") refs.push(b);
        else throw new BoardError("invalid", `tickets[${i}].blockedBy ต้องเป็น ref หรือลำดับใน tickets`);
      }
      out.blockedBy = refs;
    }
    return out;
  });
}

function normalizeNewProject(value: unknown): ProjectInput {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new BoardError("invalid", "newProject ต้องเป็น object { code, name, category?, nextFocus?, stack? }");
  }
  rejectUnknownKeys(value as Record<string, unknown>, NEW_PROJECT_KEYS, "newProject");
  return value as ProjectInput;
}

function refList(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) {
    throw new BoardError("invalid", "refs ต้องเป็นรายการ ref ของ Ticket");
  }
  return [...new Set((value as string[]).map((v) => v.trim().toUpperCase()))];
}

function rejectUnknownKeys(value: Record<string, unknown>, allowed: string[], what: string) {
  const extra = Object.keys(value).filter((k) => !allowed.includes(k));
  if (extra.length) throw new BoardError("invalid", `${what} ไม่รับ ${extra.join(", ")} (รับ: ${allowed.join(", ")})`);
}

