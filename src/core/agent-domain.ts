/**
 * Agent + Activity vocabulary shared by Board Core and the web page.
 * Keep this file free of runtime dependencies — it is bundled into the browser.
 */

export const AGENT_KINDS = ["claude-code", "opencode", "codex", "openbot", "cursor", "custom"] as const;
export type AgentKind = (typeof AGENT_KINDS)[number];

/** planner = วางแผน (OpenBot), implementer = ลงมือทำ (pick-task). */
export const AGENT_ROLES = ["planner", "implementer"] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

/**
 * Token scope (user story 77):
 * - `read`          อ่านอย่างเดียว
 * - `read-write`    อ่าน + เขียน
 * - `write-confirm` เขียนได้ แต่เปลี่ยนเฟสหรือปิดงานต้องให้เจ้าของยืนยัน
 */
export const AGENT_SCOPES = ["read", "read-write", "write-confirm"] as const;
export type AgentScope = (typeof AGENT_SCOPES)[number];

/** working = กำลังทำงาน · waiting = รอคุณ · idle = ว่าง · offline = ออฟไลน์ */
export const AGENT_STATUSES = ["working", "waiting", "idle", "offline"] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

/** Statuses an Agent may report itself; `offline` is derived from the heartbeat. */
export const REPORTABLE_STATUSES = ["working", "waiting", "idle"] as const;
export type ReportableStatus = (typeof REPORTABLE_STATUSES)[number];

/** An Agent with no heartbeat for this long shows as offline. */
export const OFFLINE_AFTER_MINUTES = 15;

/** Agent as returned by the API. The token is never part of it. */
export type Agent = {
  id: string;
  name: string;
  kind: AgentKind;
  role: AgentRole;
  scope: AgentScope;
  status: AgentStatus;
  /** ระบบที่กำลังทำ (code) or null. */
  project: string | null;
  /** งานปัจจุบัน, free text such as "INV-POS-4 เชื่อมเครื่องสแกน". */
  task: string;
  host: string;
  /** Number of updates the Agent has sent (log_progress, set_health …). */
  events: number;
  lastHeartbeatAt: string | null;
  createdAt: string;
  /** Command (argv prefix) that wakes the Agent, e.g. ["openbot-cli", "run", "planner"]; null = it polls. */
  dispatch: string[] | null;
};

/** Who caused an Activity entry. */
export const ACTIVITY_ACTORS = ["agent", "me", "git"] as const;
export type ActivityActor = (typeof ACTIVITY_ACTORS)[number];

export type ActivityEntry = {
  id: number;
  at: string;
  project: string | null;
  actor: ActivityActor;
  /** Set when actor is "agent". */
  agent: { id: string; name: string; kind: AgentKind } | null;
  text: string;
};
