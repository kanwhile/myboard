/**
 * แผน (Plan) vocabulary shared by Board Core and the web page.
 * Keep this file free of runtime dependencies — it is bundled into the browser.
 */
import type { AgentKind } from "./agent-domain.ts";
import type { Ticket } from "./domain.ts";

/**
 * pending  = รอตรวจ (the owner reviews it)
 * revising = ส่งกลับให้ Agent แก้ (waiting for `revise_plan`)
 * closed   = no draft left (all approved or removed); the plan bar is gone
 */
export const PLAN_STATUSES = ["pending", "revising", "closed"] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

/** Plan as returned by the API and by the planner's MCP tools. */
export type Plan = {
  id: number;
  /** Code of the ระบบ the plan is for. */
  project: string;
  title: string;
  note: string;
  status: PlanStatus;
  /** รอบที่: 1 for the first send, +1 each time the Agent revises the plan after the owner sent it back. */
  round: number;
  /** The owner's latest "ส่งกลับให้แก้" comment; "" until they send one. */
  feedback: string;
  /** True when `create_plan` created the ระบบ (เฟส Idea). */
  newProject: boolean;
  /** The Agent that sent the plan. */
  agent: { id: string; name: string; kind: AgentKind } | null;
  /** Every Ticket of the plan in plan order (drafts, and those already approved). */
  tickets: Ticket[];
  /** How many of `tickets` are still draft. */
  drafts: number;
  createdAt: string;
  updatedAt: string;
};
