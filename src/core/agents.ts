import type { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { BoardError, type Board } from "./board.ts";
import { HEALTHS, optionalText, requireId, requireText, type Health, type Ticket } from "./domain.ts";
import { fieldChanges, type TicketPatch } from "./tickets.ts";
import {
  ACTIVITY_ACTORS,
  AGENT_KINDS,
  AGENT_ROLES,
  AGENT_SCOPES,
  OFFLINE_AFTER_MINUTES,
  REPORTABLE_STATUSES,
  type ActivityActor,
  type ActivityEntry,
  type Agent,
  type AgentKind,
  type AgentRole,
  type AgentScope,
  type ReportableStatus,
} from "./agent-domain.ts";

/**
 * Board Core — Agents, their tokens and the Activity feed.
 * MCP and REST call into this; every permission rule lives here.
 */

export type ConnectAgentInput = {
  name?: unknown;
  kind?: unknown;
  role?: unknown;
  scope?: unknown;
  project?: unknown;
  host?: unknown;
  dispatch?: unknown;
};

export type HeartbeatInput = {
  status?: unknown;
  project?: unknown;
  task?: unknown;
  host?: unknown;
};

export type ActivityFilter = {
  actor?: string | null;
  project?: string | null;
  agent?: string | null;
  limit?: number;
};

/** What an Agent wants to do; checked against its token scope. */
export type AgentAction = "read" | "write" | "phase-or-close";

type AgentRow = {
  id: string;
  name: string;
  kind: AgentKind;
  role: AgentRole;
  scope: AgentScope;
  token_hash: string;
  status: ReportableStatus;
  project_code: string | null;
  task: string;
  host: string;
  events: number;
  last_heartbeat: string | null;
  created_at: string;
  revoked_at: string | null;
  dispatch: string | null;
};

type ActivityRow = {
  id: number;
  at: string;
  project_code: string | null;
  actor: ActivityActor;
  agent_id: string | null;
  agent_name: string | null;
  agent_kind: AgentKind | null;
  text: string;
};

const MINUTE_MS = 60 * 1000;
const MAX_TEXT = 2000;

export type AgentDesk = ReturnType<typeof createAgentDesk>;

export function createAgentDesk(db: Database, board: Board, now: () => Date = () => new Date()) {
  function toAgent(row: AgentRow): Agent {
    const beat = row.last_heartbeat ? Date.parse(row.last_heartbeat) : null;
    const offline = beat === null || now().getTime() - beat > OFFLINE_AFTER_MINUTES * MINUTE_MS;
    return {
      id: row.id,
      name: row.name,
      kind: row.kind,
      role: row.role,
      scope: row.scope,
      status: offline ? "offline" : row.status,
      project: row.project_code,
      task: row.task,
      host: row.host,
      events: row.events,
      lastHeartbeatAt: row.last_heartbeat,
      createdAt: row.created_at,
      dispatch: row.dispatch ? JSON.parse(row.dispatch) : null,
    };
  }

  function findRow(id: string): AgentRow {
    const row = db.query("SELECT * FROM agents WHERE id = ? AND revoked_at IS NULL").get(id) as AgentRow | null;
    if (!row) throw new BoardError("not-found", `ไม่พบ Agent ${id}`);
    return row;
  }

  function listAgents(): Agent[] {
    const rows = db.query("SELECT * FROM agents WHERE revoked_at IS NULL ORDER BY created_at, id").all() as AgentRow[];
    return rows.map(toAgent);
  }

  function getAgent(id: string): Agent {
    return toAgent(findRow(id));
  }

  /** Create an Agent and its token. The token is returned here and never again. */
  function connectAgent(input: ConnectAgentInput): { agent: Agent; token: string } {
    const kind = oneOf(input.kind, AGENT_KINDS, "kind");
    const name = input.name === undefined ? kind : requireText(input.name, "name", 80);
    const role = input.role === undefined ? defaultRole(kind) : oneOf(input.role, AGENT_ROLES, "role");
    const scope = input.scope === undefined ? "read-write" : oneOf(input.scope, AGENT_SCOPES, "scope");
    const project = optionalProject(input.project);
    const host = input.host === undefined ? "" : optionalText(input.host, "host", 120);
    const dispatch = optionalDispatch(input.dispatch);

    const id = "ag_" + randomBytes(6).toString("hex");
    const token = newToken();
    db.query(
      `INSERT INTO agents (id, name, kind, role, scope, token_hash, project_code, host, dispatch, created_at)
       VALUES ($id, $name, $kind, $role, $scope, $hash, $project, $host, $dispatch, $createdAt)`,
    ).run({
      id,
      name,
      kind,
      role,
      scope,
      hash: hashToken(token),
      project,
      host,
      dispatch: dispatch && JSON.stringify(dispatch),
      createdAt: now().toISOString(),
    });
    return { agent: agentChanged(id), token };
  }

  /** Replace an Agent's token; the old one stops working immediately. */
  function rotateToken(id: string): { agent: Agent; token: string } {
    const row = findRow(id);
    const token = newToken();
    db.query("UPDATE agents SET token_hash = ? WHERE id = ?").run(hashToken(token), row.id);
    return { agent: agentChanged(row.id), token };
  }

  /**
   * The owner sets how the board wakes an Agent (ticket 09): an argv prefix
   * such as ["openbot-cli", "run", "<agent>"], or null so it checks by itself.
   */
  function updateAgent(id: string, input: Record<string, unknown>): Agent {
    const row = findRow(id);
    const extra = Object.keys(input).filter((k) => k !== "dispatch");
    if (extra.length) throw new BoardError("invalid", `แก้ได้เฉพาะ dispatch (ไม่รับ ${extra.join(", ")})`);
    if (!("dispatch" in input)) return toAgent(row);
    const dispatch = optionalDispatch(input.dispatch);
    db.query("UPDATE agents SET dispatch = ? WHERE id = ?").run(dispatch && JSON.stringify(dispatch), row.id);
    return agentChanged(row.id);
  }

  /** Revoke an Agent: its token stops working and it leaves the Agents page. Its Activity stays. */
  function revokeAgent(id: string): void {
    const row = findRow(id);
    db.query("UPDATE agents SET revoked_at = ? WHERE id = ?").run(now().toISOString(), row.id);
    board.changes.publish({ type: "agent.removed", project: row.project_code, data: { id: row.id } });
  }

  /** Read an Agent after a write and tell open pages about it. */
  function agentChanged(id: string): Agent {
    const agent = getAgent(id);
    board.changes.publish({ type: "agent.changed", project: agent.project, data: agent });
    return agent;
  }

  /** Resolve a bearer token to its Agent, or reject. */
  function authenticate(token: string | null | undefined): Agent {
    if (!token) throw new BoardError("unauthorized", "ต้องส่ง Authorization: Bearer <token>");
    const row = db
      .query("SELECT * FROM agents WHERE token_hash = ? AND revoked_at IS NULL")
      .get(hashToken(token)) as AgentRow | null;
    if (!row) throw new BoardError("unauthorized", "token ไม่ถูกต้องหรือถูกยกเลิกแล้ว");
    return toAgent(row);
  }

  /**
   * Scope rules (user story 77). `phase-or-close` is allowed for `write-confirm`
   * only through an owner confirmation, which callers must route separately.
   */
  function authorize(agent: Agent, action: AgentAction): void {
    if (action === "read") return;
    if (agent.scope === "read") {
      throw new BoardError("forbidden", `${agent.name} มีสิทธิ์อ่านอย่างเดียว`);
    }
    if (action === "phase-or-close" && agent.scope === "write-confirm") {
      throw new BoardError("forbidden", `${agent.name} เปลี่ยนเฟสหรือปิดงานได้เมื่อเจ้าของยืนยันเท่านั้น`);
    }
  }

  /** The Agent is alive; optionally report what it is doing. */
  function heartbeat(agentId: string, input: HeartbeatInput = {}): Agent {
    const row = findRow(agentId);
    const status = input.status === undefined ? null : oneOf(input.status, REPORTABLE_STATUSES, "status");
    const project = input.project === undefined ? undefined : optionalProject(input.project);
    const task = input.task === undefined ? undefined : optionalText(input.task, "task", 200);
    const host = input.host === undefined ? undefined : optionalText(input.host, "host", 120);

    db.query(
      `UPDATE agents SET last_heartbeat = $beat, status = $status, project_code = $project, task = $task, host = $host
       WHERE id = $id`,
    ).run({
      id: row.id,
      beat: now().toISOString(),
      status: status ?? (task ? "working" : row.status),
      project: project === undefined ? row.project_code : project,
      task: task ?? row.task,
      host: host ?? row.host,
    });
    return agentChanged(row.id);
  }

  /** An Agent reports progress on a ระบบ; it lands in that ระบบ's Activity. */
  function logProgress(agentId: string, projectCode: unknown, text: unknown): ActivityEntry {
    const agent = getAgent(agentId);
    authorize(agent, "write");
    const code = board.getProject(requireText(projectCode, "project", 32)).code;
    const body = requireText(text, "text", MAX_TEXT);
    board.updateProject(code, {}); // movement on the ระบบ resets "นิ่ง n วัน"
    return recordAgentUpdate(agent, code, body);
  }

  /** An Agent changes a ระบบ's health and says why. */
  function setHealth(agentId: string, projectCode: unknown, health: unknown, reason: unknown) {
    const agent = getAgent(agentId);
    authorize(agent, "write");
    const code = board.getProject(requireText(projectCode, "project", 32)).code;
    const next = oneOf(health, HEALTHS, "health") as Health;
    const why = requireText(reason, "reason", MAX_TEXT);
    const project = board.updateProject(code, { health: next });
    const entry = recordAgentUpdate(agent, code, `เปลี่ยนสุขภาพงานเป็น ${next}: ${why}`);
    return { project, activity: entry };
  }

  /**
   * An Agent did something on the board that the owner should see in Activity
   * (e.g. wrote a note). Unlike `logProgress`, the ระบบ is optional and it does
   * not count as movement on the ระบบ. Callers authorize first.
   */
  function recordAgentLine(agentId: string, projectCode: string | null, text: string): ActivityEntry {
    return recordAgentUpdate(getAgent(agentId), projectCode, text.slice(0, MAX_TEXT));
  }

  /**
   * An Agent edits a Ticket. Each Sprint Board field that changes (`fieldChanges`)
   * is one Activity line in the Agent's name; the Board logs only the owner's edits.
   * Callers authorize first and log status moves themselves.
   */
  function updateTicketAs(agent: Agent, ref: string, patch: TicketPatch): Ticket {
    const before = board.getTicket(ref);
    const after = board.updateTicket(ref, patch, agent.name);
    for (const line of fieldChanges(before, after)) recordAgentUpdate(agent, after.project, line);
    return after;
  }

  function recordAgentUpdate(agent: Agent, projectCode: string | null, text: string): ActivityEntry {
    db.query("UPDATE agents SET events = events + 1 WHERE id = ?").run(agent.id);
    const entry = insertActivity("agent", projectCode, agent.id, text);
    agentChanged(agent.id); // its update count moved
    return entry;
  }

  /** The owner (or a git hook) adds an entry. */
  function recordActivity(input: { actor?: unknown; project?: unknown; text?: unknown }): ActivityEntry {
    const actor = input.actor === undefined ? "me" : oneOf(input.actor, ["me", "git"] as const, "actor");
    const project = optionalProject(input.project);
    return insertActivity(actor, project, null, requireText(input.text, "text", MAX_TEXT));
  }

  /**
   * `POST /api/activity`: who wrote the line? Anyone presenting credentials is
   * an Agent and must authenticate (a bad token is refused, never downgraded
   * to the owner); without credentials it is the owner's own note.
   */
  function postActivity(
    credentials: { presented: boolean; token: string | null },
    input: { actor?: unknown; project?: unknown; text?: unknown },
  ): ActivityEntry {
    if (credentials.presented || credentials.token) {
      return logProgress(authenticate(credentials.token).id, input.project, input.text);
    }
    return recordActivity(input);
  }

  /** `get_project`: one ระบบ with its latest Activity. */
  function projectWithActivity(code: unknown, limit = 20) {
    const project = board.getProject(String(code ?? ""));
    return { project, activity: listActivity({ project: project.code, limit }) };
  }

  /**
   * The board logs what it did for an Agent (e.g. waking it, ticket 09). The
   * owner's action caused it, so it is the owner's line, tied to the Agent.
   */
  function recordWake(agentId: string, project: string | null, text: string): ActivityEntry {
    return insertActivity("me", project, agentId, text.slice(0, MAX_TEXT));
  }

  function insertActivity(actor: ActivityActor, project: string | null, agentId: string | null, text: string) {
    const result = db
      .query("INSERT INTO activity (at, project_code, actor, agent_id, text) VALUES (?, ?, ?, ?, ?)")
      .run(now().toISOString(), project, actor, agentId, text);
    const entry = getActivity(Number(result.lastInsertRowid));
    board.changes.publish({ type: "activity.added", project, data: entry });
    return entry;
  }

  function getActivity(id: number): ActivityEntry {
    const row = db.query(`${ACTIVITY_SELECT} WHERE a.id = ?`).get(id) as ActivityRow;
    return toActivity(row);
  }

  /** One Activity entry by id (e.g. to lift it into a note). */
  function findActivity(id: unknown): ActivityEntry {
    const n = requireId(id);
    const row = db.query(`${ACTIVITY_SELECT} WHERE a.id = ?`).get(n) as ActivityRow | null;
    if (!row) throw new BoardError("not-found", `ไม่พบบันทึก ${n}`);
    return toActivity(row);
  }

  /** Newest first. Filter by actor (agent / me / git), ระบบ, or a single Agent. */
  function listActivity(filter: ActivityFilter = {}): ActivityEntry[] {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (filter.actor) {
      where.push("a.actor = ?");
      params.push(oneOf(filter.actor, ACTIVITY_ACTORS, "actor"));
    }
    if (filter.project) {
      where.push("a.project_code = ?");
      params.push(filter.project.trim().toUpperCase());
    }
    if (filter.agent) {
      where.push("a.agent_id = ?");
      params.push(filter.agent);
    }
    const limit = Math.min(Math.max(filter.limit ?? 200, 1), 500);
    const sql = `${ACTIVITY_SELECT} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY a.id DESC LIMIT ${limit}`;
    return (db.query(sql).all(...params) as ActivityRow[]).map(toActivity);
  }

  /**
   * The board itself moves an Agent between working and waiting (รอคุณ),
   * e.g. when it files or gets back a blocking request. Not a heartbeat.
   */
  function setWorkState(agentId: string, status: ReportableStatus, task: string): Agent {
    const row = findRow(agentId);
    db.query("UPDATE agents SET status = ?, task = ? WHERE id = ?").run(status, task.slice(0, 200), row.id);
    return agentChanged(row.id);
  }

  function optionalProject(value: unknown): string | null {
    if (value === undefined || value === null || value === "") return null;
    if (typeof value !== "string") throw new BoardError("invalid", "project ต้องเป็นรหัสระบบ");
    return board.getProject(value).code;
  }

  return {
    listAgents,
    getAgent,
    connectAgent,
    updateAgent,
    rotateToken,
    revokeAgent,
    authenticate,
    authorize,
    heartbeat,
    setWorkState,
    logProgress,
    setHealth,
    recordActivity,
    recordAgentLine,
    updateTicketAs,
    postActivity,
    projectWithActivity,
    recordWake,
    listActivity,
    findActivity,
  };
}

const ACTIVITY_SELECT = `
  SELECT a.id, a.at, a.project_code, a.actor, a.agent_id, a.text,
         g.name AS agent_name, g.kind AS agent_kind
  FROM activity a LEFT JOIN agents g ON g.id = a.agent_id`;

function toActivity(row: ActivityRow): ActivityEntry {
  return {
    id: row.id,
    at: row.at,
    project: row.project_code,
    actor: row.actor,
    agent: row.agent_id ? { id: row.agent_id, name: row.agent_name ?? "Agent", kind: row.agent_kind ?? "custom" } : null,
    text: row.text,
  };
}

function defaultRole(kind: AgentKind): AgentRole {
  return kind === "openbot" ? "planner" : "implementer";
}

function newToken(): string {
  return "dvb_" + randomBytes(32).toString("base64url");
}

/** Tokens are stored only as a SHA-256 hash. */
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new BoardError("invalid", `${field} ต้องเป็นหนึ่งใน: ${allowed.join(", ")}`);
  }
  return value as T;
}

/** A dispatch channel is an argv prefix: a non-empty list of strings. */
function optionalDispatch(value: unknown): string[] | null {
  if (value === undefined || value === null) return null;
  const ok =
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 16 &&
    value.every((s) => typeof s === "string" && s !== "" && s.length <= 500);
  if (!ok) throw new BoardError("invalid", "dispatch ต้องเป็นรายการคำสั่ง (string) อย่างน้อย 1 ตัว");
  return value as string[];
}

