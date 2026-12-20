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
  /** Where the repo is on this machine (absolute), for "รัน"; "" until the owner sets it. */
  repoPath: string;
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

/**
 * `on-staging` (ทดสอบบน staging): the PR is merged and the owner tries it on staging
 * before the Ticket is done (ADR-0008). Only the owner moves a Ticket out of it.
 */
export const TICKET_STATUSES = ["draft", "queued", "in-progress", "in-review", "on-staging", "unclear", "done"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const PRIORITIES = ["P1", "P2", "P3"] as const;
export type Priority = (typeof PRIORITIES)[number];

export type AcItem = { text: string; done: boolean };

/** How bad the problem is; not tied to Type, and not the order of work (that is priority). Most severe first. */
export const SEVERITIES = ["Critical", "High", "Medium", "Low"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const TICKET_TYPES = ["Bug", "Feature", "Task", "Question", "Docs"] as const;
export type TicketType = (typeof TICKET_TYPES)[number];

/** A Sprint's life: planned → active → closed. One Sprint at most is active: the current Sprint. */
export const SPRINT_STATES = ["planned", "active", "closed"] as const;
export type SprintState = (typeof SPRINT_STATES)[number];

/** Sprint as returned by the API. `start` / `end` are YYYY-MM-DD. */
export type Sprint = {
  id: number;
  name: string;
  start: string;
  end: string;
  state: SprintState;
  createdAt: string;
  updatedAt: string;
};

/** The Sprint a Ticket is in, as the Ticket shows it. */
export type TicketSprint = { id: number; name: string };

/** A release label: รอบ UAT `uat-YYYY.MM.DD-N` or รอบ Prod `vYYYY.MM.DD-N` (N ≥ 1, a real date). */
export const RELEASE_PREFIX = { uat: "uat-", prod: "v" } as const;
export type ReleaseKind = keyof typeof RELEASE_PREFIX;

/** The Ticket field that holds a release label of `kind`. */
export function releaseField(kind: ReleaseKind): "uatRelease" | "prodRelease" {
  return kind === "uat" ? "uatRelease" : "prodRelease";
}

/** The release labels of `kind` that `tickets` carry, repeats included; for `nextRelease`. */
export function releaseLabels(tickets: readonly { uatRelease: string | null; prodRelease: string | null }[], kind: ReleaseKind): string[] {
  return tickets.map((t) => t[releaseField(kind)]).filter((x): x is string => !!x);
}

/** The date and round number of a release label of `kind`, or null if it is not one. */
export function parseRelease(kind: ReleaseKind, value: string): { date: string; n: number } | null {
  const m = /^(\d{4})\.(\d{2})\.(\d{2})-([1-9]\d*)$/.exec(value.startsWith(RELEASE_PREFIX[kind]) ? value.slice(RELEASE_PREFIX[kind].length) : "");
  if (!m) return null;
  const [, y, mo, d, n] = m;
  const date = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  if (date.getUTCFullYear() !== Number(y) || date.getUTCMonth() !== Number(mo) - 1 || date.getUTCDate() !== Number(d)) return null;
  return { date: `${y}-${mo}-${d}`, n: Number(n) };
}

/**
 * The next release label of `kind` on `date` (YYYY-MM-DD): N is one more than the
 * highest N among `existing` labels of that kind and day ("รอบใหม่วันนี้").
 */
export function nextRelease(kind: ReleaseKind, date: string, existing: readonly (string | null)[]): string {
  const top = existing.reduce((max, label) => {
    const r = label ? parseRelease(kind, label) : null;
    return r && r.date === date ? Math.max(max, r.n) : max;
  }, 0);
  return `${RELEASE_PREFIX[kind]}${date.replaceAll("-", ".")}-${top + 1}`;
}

/**
 * The Sprint Board's order inside a column: priority (P1 first), then severity
 * (Critical first, none last), then ref (ระบบ code, then number).
 */
export function compareBoardOrder(
  a: { priority: string; severity: Severity | null; ref: string },
  b: { priority: string; severity: Severity | null; ref: string },
): number {
  const rank = (s: Severity | null) => (s ? SEVERITIES.indexOf(s) : SEVERITIES.length);
  const split = (ref: string) => {
    const m = /^(.*)-(\d+)$/.exec(ref);
    return m ? { code: m[1]!, n: Number(m[2]) } : { code: ref, n: 0 };
  };
  const ra = split(a.ref);
  const rb = split(b.ref);
  return (
    a.priority.localeCompare(b.priority) ||
    rank(a.severity) - rank(b.severity) ||
    (ra.code < rb.code ? -1 : ra.code > rb.code ? 1 : 0) ||
    ra.n - rb.n
  );
}

/** Who changed a Ticket: `"owner"`, or the name of the Agent that did it. */
export type Actor = "owner" | (string & {});

/** The steps of `/pick-task`, in order; a running Ticket reports which one it is on. */
export const PICK_STEPS = ["worktree", "tdd", "code", "verify", "open-pr", "self-review", "ci"] as const;
export type PickStep = (typeof PICK_STEPS)[number];
export const PICK_STEP_LABELS: Record<PickStep, string> = {
  worktree: "เข้า worktree",
  tdd: "เขียน test (TDD)",
  code: "แก้โค้ดให้ผ่าน",
  verify: "verify",
  "open-pr": "เปิด PR",
  "self-review": "self-review",
  ci: "CI เขียว",
};

/** PR states as GitHub reports them (DIRTY = conflicts with the base branch). */
export const PR_STATES = ["OPEN", "DIRTY", "CHANGES_REQUESTED", "MERGED"] as const;
export type PrState = (typeof PR_STATES)[number];
export type TicketPr = { number: number; state: PrState; url: string };

/**
 * CI of the Ticket's PR as GitHub last said: pass (every check passed or was skipped) ·
 * fail (any check failed) · pending (a check still runs) · none (the PR has no checks).
 */
export const CI_STATES = ["pass", "fail", "pending", "none"] as const;
export type CiState = (typeof CI_STATES)[number];

/**
 * Write-back headings pick-task uses (stored without the leading `## `).
 * - `คำถาม` / `รอเจ้าของตัดสิน` → a decision todo; an in-progress Ticket goes unclear
 * - `หยุดเพราะโควตา` → quotaStop, shown in Attention and the คิว tab
 * - `วิธีทดสอบบน staging` → the steps (ทำอะไร → ควรเห็นอะไร) the UAT todo shows; optional
 * The board writes back the owner's side under `คำตอบเจ้าของ` and `ขอแก้จากเจ้าของ`.
 */
export const SECTION = {
  question: "คำถาม",
  ownerDecision: "รอเจ้าของตัดสิน",
  quotaStop: "หยุดเพราะโควตา",
  answer: "คำตอบเจ้าของ",
  changes: "ขอแก้จากเจ้าของ",
  uatSteps: "วิธีทดสอบบน staging",
} as const;

/** One write-back on a Ticket. `by` is the Agent's name or "owner". */
export type TicketSection = { heading: string; body: string; by: Actor; at: string };

/** Image types a Ticket accepts, recognised from the file's bytes (never SVG: it can carry script). */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;
/** Text files a Ticket accepts (ticket 17), recognised by extension; the content must be UTF-8. */
export const TEXT_TYPES = ["text/markdown", "text/html"] as const;
export const ATTACHMENT_TYPES = [...IMAGE_TYPES, ...TEXT_TYPES] as const;
export type AttachmentType = (typeof ATTACHMENT_TYPES)[number];
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export function isImageType(mime: string): boolean {
  return (IMAGE_TYPES as readonly string[]).includes(mime);
}

/** A file attached to a Ticket, without its bytes. `url` serves the file; `by` is the Agent's name or "owner". */
export type TicketAttachment = {
  id: number;
  filename: string;
  mime: AttachmentType;
  size: number;
  by: Actor;
  at: string;
  url: string;
};

/** When pick-task stopped for quota and what it wrote under `## หยุดเพราะโควตา`. */
export type QuotaStop = { at: string; note: string };

/**
 * The latest "รัน" of a Ticket. `ended` / `failed` say how the OpenCode process
 * finished, not whether the work is done: that is the Ticket's status.
 */
export type TicketRun = {
  /**
   * `lost` = it has not ended as far as the board knows, but the เครื่อง it runs on
   * is not connected: nobody can say how it is doing until that machine's runner is back.
   */
  state: "running" | "lost" | "ended" | "failed";
  sessionId: string;
  worktree: string;
  startedAt: string;
  endedAt: string | null;
  /** When its เครื่อง was last heard from; set only while `state` is `lost`. */
  lostSince: string | null;
  /** The error, or the Agent's last words; "" while running. */
  note: string;
  /** The worktree was removed after the PR was merged (ticket 20): the session has no folder to open in. */
  worktreeRemoved: boolean;
  /** Shell command that opens the session in OpenCode — on the machine named in `machine`; "" once the worktree is removed. */
  command: string;
  /** Where it ran: the name of a เครื่อง, or "server" for the board's own machine. */
  machine: string;
  /**
   * When the owner asked to stop it, or null. While the run has not ended (a เครื่อง
   * stops it once its runner hears), it is on its way to stopping.
   */
  stopRequestedAt: string | null;
};

/** `GET /api/tickets/:ref/run/log`: OpenCode's log of the latest run as lines; `note` says why there are none. */
export type RunLog = {
  ref: string;
  machine: string;
  state: TicketRun["state"];
  startedAt: string;
  endedAt: string | null;
  lines: string[];
  note: string;
};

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
  /** แผน (Plan) the Ticket came from, or null for one added by hand. */
  planId: number | null;
  /**
   * Assignee (ผู้ทำ) — who the Ticket is given to, free text; may be set before anyone picks it up.
   * An Agent that picks it up while it is "" becomes the Assignee.
   */
  by: string;
  /** The Sprint the Ticket is in, or null. */
  sprint: TicketSprint | null;
  /** รอบ UAT `uat-YYYY.MM.DD-N`, or null. A label only: it never moves the status. */
  uatRelease: string | null;
  /** รอบ Prod `vYYYY.MM.DD-N`, or null. Needs no รอบ UAT first. */
  prodRelease: string | null;
  severity: Severity | null;
  type: TicketType | null;
  /** Reported by pick-task while it works; "" until reported. */
  branch: string;
  worktree: string;
  /** herdr tab, e.g. "herdr w3 · task-2". */
  tab: string;
  /** บัญชี / โมเดล, e.g. "opus · gun-work". */
  model: string;
  /** Current pick-task step, or null before the Agent reports one. */
  step: PickStep | null;
  /**
   * The branch of the fix round UAT on staging asked for (`<branch>-uat<n>`, ADR-0008), from
   * the owner's ขอแก้ until that round's PR is merged or the Ticket is done; null = none open.
   */
  uatBranch: string | null;
  pr: TicketPr | null;
  /** CI of `pr` as the board last read it from GitHub; null until read, and again for a new PR. */
  ci: CiState | null;
  /** What pick-task (or the owner) wrote back under a heading, oldest first. */
  sections: TicketSection[];
  /** Images attached by the owner or an Agent, oldest first; the detail links them by `url`. */
  attachments: TicketAttachment[];
  /** Set while pick-task is stopped for quota; cleared on any status change. */
  quotaStop: QuotaStop | null;
  /** The latest run started from the board, or null. */
  run: TicketRun | null;
  createdAt: string;
  updatedAt: string;
  /** Every status change, oldest first. */
  history: TicketEvent[];
};

/**
 * Buckets for display: ทำอยู่ = in-progress + in-review + on-staging + unclear · รอทำ = queued ·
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

/** The Ticket's PR waits for an Agent: the owner asked for changes, or it conflicts. "รัน" then fixes that PR. */
export function prNeedsFix(t: { pr: TicketPr | null }): boolean {
  return t.pr?.state === "CHANGES_REQUESTED" || t.pr?.state === "DIRTY";
}

/** How the board starts the owner's words under `ขอแก้จากเจ้าของ` when UAT on staging asked for changes. */
export const UAT_CHANGES = "UAT บน staging";

const UAT_ROUND = /-uat(\d+)$/;

/**
 * The branch of the next fix round after UAT on staging, recorded on the Ticket when the
 * owner asks for changes: `<branch>-uat<n>`, one after the merged branch's own round.
 */
export function nextUatBranch(t: Pick<Ticket, "ref" | "branch">): string {
  const merged = t.branch || `task/${t.ref.toLowerCase()}`;
  const round = UAT_ROUND.exec(merged);
  return round ? merged.replace(UAT_ROUND, `-uat${Number(round[1]) + 1}`) : `${merged}-uat1`;
}

/**
 * A run on the Ticket that worked on `branch` was not the fix round now open, so it was the
 * merged PR's (or an earlier one's): its worktree may go once the PR is merged.
 */
export function outsideUatRound(t: Pick<Ticket, "uatBranch">, branch: string): boolean {
  return t.uatBranch === null || branch !== t.uatBranch;
}

/**
 * What the next /run-task-queue round does with a Ticket in review:
 * fix-conflict (PR DIRTY) · address-review (CHANGES_REQUESTED) ·
 * owner-review (OPEN, waits for the owner) · close (MERGED, owner marks done) · no-pr.
 */
export const REVIEW_NEXT = ["fix-conflict", "address-review", "owner-review", "close", "no-pr"] as const;
export type ReviewNext = (typeof REVIEW_NEXT)[number];

/** The คิว tab (GET /api/queue). */
export type QueueView = {
  /** in-progress Tickets, oldest first. */
  running: Ticket[];
  /**
   * queued Tickets in queue order; blocked ones last, with the refs they still wait on
   * and why รัน would be refused now (`RunPlacement.cannotRun`; null = it may run).
   */
  queued: (Ticket & { waitingOn: string[]; cannotRun: string | null })[];
  /** in-review Tickets and what the next round does; `cannotRun` as above, for a PR to fix. */
  review: (Ticket & { next: ReviewNext; cannotRun: string | null })[];
  /** on-staging Tickets waiting for the owner's UAT, with their ระบบ's staging link (ADR-0008). */
  staging: (Ticket & { staging: string })[];
  /** in-progress / in-review Tickets stopped for quota, waiting for "ใส่กลับเข้าคิว". */
  quotaStopped: Ticket[];
};

/* ===== Errors and input checks shared by every Board Core module ===== */

/** `unavailable`: nothing wrong with the request — the board cannot deal with it right now; ask again. */
export type BoardErrorKind = "invalid" | "not-found" | "conflict" | "unauthorized" | "forbidden" | "unavailable";

/** A domain rule said no; adapters map `kind` onto their own status codes. */
export class BoardError extends Error {
  constructor(
    readonly kind: BoardErrorKind,
    message: string,
  ) {
    super(message);
  }
}

/** A numeric id, as a number or the digits of a URL path segment. */
export function requireId(value: unknown, field = "id"): number {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof n !== "number" || !Number.isInteger(n)) throw new BoardError("invalid", `${field} ต้องเป็นตัวเลข`);
  return n;
}

/** A required, non-blank string (trimmed), at most `max` characters. */
export function requireText(value: unknown, field: string, max = Infinity): string {
  if (typeof value !== "string" || value.trim() === "") throw new BoardError("invalid", `ต้องระบุ ${field}`);
  if (value.length > max) throw new BoardError("invalid", `${field} ยาวได้ไม่เกิน ${max} ตัวอักษร`);
  return value.trim();
}

/** An optional string (trimmed), at most `max` characters; missing or null is "". */
export function optionalText(value: unknown, field: string, max = Infinity): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new BoardError("invalid", `${field} ต้องเป็นข้อความ`);
  if (value.length > max) throw new BoardError("invalid", `${field} ยาวได้ไม่เกิน ${max} ตัวอักษร`);
  return value.trim();
}

/** Keep Activity lines short. */
export function clip(text: string, max = 200) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** `owner/repo` (lowercase) of a repo link or git remote on github.com; null for anything else. */
export function slugOfRepo(link: string): string | null {
  const m = /(?:^|[/@])github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?(?:[/?#].*)?$/i.exec(link.trim());
  return m ? m[1]!.toLowerCase() : null;
}
