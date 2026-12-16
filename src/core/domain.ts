/**
 * Domain vocabulary shared by Board Core and the web page.
 * Keep this file free of runtime dependencies — it is bundled into the browser.
 */

export const PHASES = [
  "Idea / Scoping",
  "Design / Architecture",
  "In Development",
  "Testing / UAT",
  "Deployed / Live",
  "Maintenance / On Hold",
] as const;
export type Phase = (typeof PHASES)[number];

export const HEALTHS = ["On Track", "At Risk", "Blocked"] as const;
export type Health = (typeof HEALTHS)[number];

export type Links = { repo: string; staging: string; prod: string };

/** ระบบ as returned by the API. */
export type Project = {
  code: string;
  name: string;
  category: string;
  phase: Phase;
  health: Health;
  nextFocus: string;
  blocker: string;
  stack: string[];
  links: Links;
  startDate: string | null;
  targetDate: string | null;
  createdAt: string;
  updatedAt: string;
  /** Whole days since `updatedAt`, as of the board's clock. */
  daysSinceUpdate: number;
  /** True when the ระบบ should carry the "นิ่ง n วัน" label. */
  stale: boolean;
  /** Ticket counts and progress, computed from this ระบบ's Tickets. */
  tickets: TicketSummary;
};

export const TICKET_STATUSES = ["draft", "queued", "in-progress", "in-review", "unclear", "done"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const PRIORITIES = ["P1", "P2", "P3"] as const;
export type Priority = (typeof PRIORITIES)[number];

export type AcItem = { text: string; done: boolean };

/** Who changed a Ticket. Only the owner exists until agents arrive (ticket 03). */
export type Actor = "owner";

export type TicketEvent = {
  at: string;
  actor: Actor;
  from: TicketStatus | null;
  to: TicketStatus;
};

/** Ticket as returned by the API. */
export type Ticket = {
  /** `<code>-<n>`, fixed for the Ticket's whole life. */
  ref: string;
  /** Code of the ระบบ this Ticket belongs to. */
  project: string;
  title: string;
  detail: string;
  ac: AcItem[];
  priority: Priority;
  blockedBy: string[];
  /** True while any ref in `blockedBy` is not `done`. */
  blocked: boolean;
  status: TicketStatus;
  plannedBy: string;
  /** ผู้ทำ — who is working on the Ticket. */
  by: string;
  createdAt: string;
  updatedAt: string;
  /** Every status change, oldest first. */
  history: TicketEvent[];
};

/**
 * Buckets for display: ทำอยู่ = in-progress + in-review + unclear · รอทำ = queued ·
 * เสร็จ = done · Draft = draft. `total` and `progress` leave drafts out.
 */
export type TicketSummary = {
  total: number;
  active: number;
  queued: number;
  done: number;
  draft: number;
  /** done ÷ total as a whole percent; 0 when there are no non-draft Tickets. */
  progress: number;
};

/**
 * Search + filters for the overview views (ticket 10). Search matches name,
 * code or Blocker text, ignoring case. Absent fields filter nothing.
 * Shared: Board Core filters REST results with it, the page filters live state.
 */
export type ProjectFilter = { q?: string; phase?: Phase; health?: Health; stale?: boolean };

export function matchesFilter(p: Project, f: ProjectFilter): boolean {
  if (f.phase && p.phase !== f.phase) return false;
  if (f.health && p.health !== f.health) return false;
  if (f.stale && !p.stale) return false;
  const q = f.q?.trim().toLowerCase();
  if (q && ![p.name, p.code, p.blocker].some((s) => s.toLowerCase().includes(q))) return false;
  return true;
}
