import type { Database } from "bun:sqlite";
import { BoardError, type Board } from "./board.ts";
import type { AgentDesk } from "./agents.ts";
import type { Agent, AgentKind } from "./agent-domain.ts";
import { optionalText, requireText } from "./domain.ts";
import {
  approvedAnswer,
  type Verdict,
  REQUEST_STATUSES,
  REQUEST_TYPE_LABELS,
  REQUEST_TYPES,
  type ChecklistItem,
  type InboxRequest,
  type RequestOption,
  type RequestStatus,
  type RequestType,
  type RequestWhere,
} from "./request-domain.ts";

/**
 * Board Core — รอคุณ (Inbox). Agents file requests for things they cannot do
 * themselves; the owner does them at the destination and ticks them here.
 *
 * The board never takes a secret: a `secret` request carries only the
 * variable name and the file, and ticking it is just a signal.
 */

export type RequestInput = Record<string, unknown>;

/** A closed todo, plus the Agent the board put back to work (if any). */
export type Resolution = { request: InboxRequest; agent: Agent | null };

export type InboxSummary = {
  open: number;
  blocking: number;
  byProject: Record<string, { open: number; blocking: number }>;
};

export type RequestFilter = { status?: string | null; project?: string | null };

type RequestRow = {
  id: number;
  type: RequestType;
  status: RequestStatus;
  agent_id: string | null;
  agent_name: string | null;
  agent_kind: AgentKind | null;
  project_code: string | null;
  ticket_ref: string | null;
  title: string;
  detail: string;
  where_json: string;
  options_json: string;
  checklist_json: string;
  blocking: number;
  source: string | null;
  answer: string | null;
  created_at: string;
  resolved_at: string | null;
};

const MAX_TITLE = 200;
const MAX_TEXT = 2000;
const MAX_ITEMS = 20;

/** Keys a request may carry. Anything else is rejected, so no value can slip in. */
const REQUEST_KEYS = ["type", "project", "ticket", "title", "detail", "where", "options", "checklist", "blocking"];
const WHERE_KEYS = ["file", "variable", "line", "url", "place"];

export type Inbox = ReturnType<typeof createInbox>;

/** A todo Board Core files (for an Agent, or of its own). */
type FiledInput = {
  type: "decision" | "approve";
  project: string;
  ticket: string;
  title: string;
  detail: string;
  source: string;
  options?: RequestOption[];
  where?: RequestWhere;
  blocking?: boolean;
  once?: boolean;
  toast?: string;
};

export function createInbox(db: Database, board: Board, desk: AgentDesk, now: () => Date = () => new Date()) {
  function get(id: unknown): InboxRequest {
    const n = typeof id === "string" ? Number(id) : id;
    if (typeof n !== "number" || !Number.isInteger(n)) throw new BoardError("invalid", "id ต้องเป็นตัวเลข");
    const row = db.query(`${SELECT} WHERE r.id = ?`).get(n) as RequestRow | null;
    if (!row) throw new BoardError("not-found", `ไม่พบ todo ${n}`);
    return toRequest(row);
  }

  /** Open ones first (blocking, then oldest), then done ones newest first. */
  function list(filter: RequestFilter = {}): InboxRequest[] {
    const where: string[] = [];
    const params: string[] = [];
    if (filter.status) {
      where.push("r.status = ?");
      params.push(oneOf(filter.status, REQUEST_STATUSES, "status"));
    }
    if (filter.project) {
      where.push("r.project_code = ?");
      params.push(filter.project.trim().toUpperCase());
    }
    const sql = `${SELECT} ${where.length ? "WHERE " + where.join(" AND ") : ""}
      ORDER BY r.status <> 'open', CASE WHEN r.status = 'open' THEN -r.blocking ELSE 0 END,
               CASE WHEN r.status = 'open' THEN r.id ELSE -r.id END`;
    return (db.query(sql).all(...params) as RequestRow[]).map(toRequest);
  }

  /** `request_from_me`: an Agent asks the owner for something. */
  function requestFromAgent(agentId: string, input: RequestInput): InboxRequest {
    const agent = desk.getAgent(agentId);
    desk.authorize(agent, "write");
    const fields = normalize(input, { projectRequired: true });
    const id = insert({ ...fields, agentId: agent.id });
    desk.logProgress(agent.id, fields.project, `ฝาก todo: ${fields.title}`);
    const request = get(id);
    board.changes.publish({
      type: "todo.created",
      project: request.project,
      data: request,
      toast: `${agent.name} ฝาก todo: ${request.title}`,
    });
    if (fields.blocking) desk.setWorkState(agent.id, "waiting", `รอคุณ: ${fields.title}`);
    return request;
  }

  /** The owner jots down a todo of their own (default: ทำแทน, never blocking). */
  function addOwnTodo(input: RequestInput): InboxRequest {
    const fields = normalize({ type: "manual", ...input }, { projectRequired: false });
    if (input.blocking === true) throw new BoardError("invalid", "todo ของเจ้าของไม่มี Agent รอ (blocking ใช้ไม่ได้)");
    const request = get(insert({ ...fields, agentId: null }));
    board.changes.publish({ type: "todo.created", project: request.project, data: request });
    return request;
  }

  /**
   * The owner did it. What they may send depends on the type — and never a
   * secret value:
   * - secret / login / manual: nothing (ticking is the signal)
   * - approve: optional `changes` (ขอแก้แทนการอนุมัติ)
   * - decision: `option` (index) or `answer` (free text)
   */
  function resolve(id: unknown, body: Record<string, unknown>): Resolution {
    const request = requireOpen(id);
    let answer: string;
    let verdict: Verdict = { approved: false };
    switch (request.type) {
      case "decision": {
        rejectUnknownKeys(body, ["option", "answer"], "คำตอบ");
        if ((body.option === undefined) === (body.answer === undefined)) {
          throw new BoardError("invalid", "เลือกตัวเลือก (option) หรือพิมพ์คำตอบ (answer) อย่างใดอย่างหนึ่ง");
        }
        if (body.option !== undefined) {
          const option = request.options[body.option as number];
          if (!Number.isInteger(body.option) || !option) throw new BoardError("invalid", "option ต้องเป็นเลขลำดับของตัวเลือก");
          answer = `เลือก: ${option.label}`;
        } else {
          answer = requireText(body.answer, "answer", MAX_TEXT);
        }
        break;
      }
      case "approve": {
        rejectUnknownKeys(body, ["changes", "comment"], "คำตอบ");
        const changes = body.changes === undefined || body.changes === "" ? null : requireText(body.changes, "changes", MAX_TEXT);
        const comment = body.comment === undefined || body.comment === "" ? null : requireText(body.comment, "comment", MAX_TEXT);
        if (changes && comment) throw new BoardError("invalid", "อนุมัติพร้อมความเห็น (comment) หรือขอแก้ (changes) อย่างใดอย่างหนึ่ง");
        answer = changes ? `ขอแก้: ${changes}` : approvedAnswer(comment);
        verdict = { approved: !changes };
        break;
      }
      default:
        rejectUnknownKeys(body, [], "การติ๊ก todo");
        answer = REQUEST_TYPE_LABELS[request.type].done;
    }
    if (request.type === "manual" && request.checklist.length) {
      setChecklist(request.id, request.checklist.map((c) => ({ ...c, done: true })));
    }
    return close(request, answer, "done", verdict);
  }

  /** Tick one checklist item of a ทำแทน todo; ticking the last one closes it. */
  function checkItem(id: unknown, index: number, body: Record<string, unknown>): Resolution {
    const request = requireOpen(id);
    rejectUnknownKeys(body, ["done"], "checklist");
    if (typeof body.done !== "boolean") throw new BoardError("invalid", "done ต้องเป็น true / false");
    const item = request.checklist[index];
    if (!Number.isInteger(index) || !item) throw new BoardError("not-found", `ไม่พบขั้นตอนที่ ${index} ใน todo นี้`);
    const checklist = request.checklist.map((c, i) => (i === index ? { ...c, done: body.done as boolean } : c));
    setChecklist(request.id, checklist);
    if (checklist.every((c) => c.done)) return close(get(request.id), REQUEST_TYPE_LABELS.manual.done);
    const updated = get(request.id);
    board.changes.publish({ type: "todo.updated", project: updated.project, data: updated });
    return { request: updated, agent: null };
  }

  /**
   * The owner calls a todo off. The Agent finds `cancelled` and the reason in
   * `get_request`, and goes back to work if nothing else blocks it. Board Core
   * rules that react to a done todo (PR review, write-back decisions) ignore it.
   */
  function cancel(id: unknown, body: Record<string, unknown>): Resolution {
    const request = requireOpen(id);
    rejectUnknownKeys(body, ["reason"], "การยกเลิก todo");
    const reason = body.reason === undefined || body.reason === "" ? null : requireText(body.reason, "reason", MAX_TEXT);
    return close(request, reason ? `ยกเลิก: ${reason}` : "ยกเลิก", "cancelled");
  }

  /** The owner deletes a todo they jotted down themselves. An Agent's todo is cancelled instead, so the Agent can tell. */
  function remove(id: unknown): number {
    const request = get(id);
    if (request.agent) {
      throw new BoardError("conflict", `todo ${request.id} เป็นของ ${request.agent.name} — ลบไม่ได้ ใช้ยกเลิกแทน เพื่อให้ Agent รู้`);
    }
    db.query("DELETE FROM requests WHERE id = ?").run(request.id);
    board.changes.publish({ type: "todo.deleted", project: request.project, data: { id: request.id } });
    return request.id;
  }

  function requireOpen(id: unknown): InboxRequest {
    const request = get(id);
    if (request.status !== "open") throw new BoardError("conflict", `todo ${request.id} ปิดไปแล้ว`);
    return request;
  }

  function setChecklist(id: number, checklist: ChecklistItem[]) {
    db.query("UPDATE requests SET checklist_json = ? WHERE id = ?").run(JSON.stringify(checklist), id);
  }

  /** Close with the answer, log it, and hand the Agent back its work if nothing else blocks it. */
  function close(
    request: InboxRequest,
    answer: string,
    status: "done" | "cancelled" = "done",
    verdict: Verdict = { approved: false },
  ): Resolution {
    db.query("UPDATE requests SET status = ?, answer = ?, resolved_at = ? WHERE id = ?").run(
      status,
      answer,
      now().toISOString(),
      request.id,
    );
    if (request.project) board.updateProject(request.project, {});
    desk.recordActivity({ actor: "me", project: request.project, text: `${request.title} → ${answer}` });
    const closed = get(request.id);
    if (status === "cancelled") {
      board.changes.publish({ type: "todo.cancelled", project: closed.project, data: closed });
    } else {
      board.changes.publish({ type: "todo.resolved", project: closed.project, data: closed });
      for (const listener of resolvedListeners) listener(closed, verdict);
    }

    let agent: Agent | null = null;
    if (request.blocking && request.agent) {
      const row = db.query("SELECT status, revoked_at FROM agents WHERE id = ?").get(request.agent.id) as
        | { status: string; revoked_at: string | null }
        | null;
      if (row && !row.revoked_at && row.status === "waiting" && !isBlocked(request.agent.id)) {
        agent = desk.setWorkState(request.agent.id, "working", `ทำต่อหลัง: ${request.title}`);
      }
    }
    return { request: closed, agent };
  }

  /** The Agent still waits on at least one open blocking todo. */
  function isBlocked(agentId: string): boolean {
    return !!db.query("SELECT 1 FROM requests WHERE agent_id = ? AND status = 'open' AND blocking = 1 LIMIT 1").get(agentId);
  }

  /**
   * Other Board Core rules react to a closed todo here (e.g. the tracker's owner
   * confirmation). `verdict` says what the owner decided, so no rule reads it
   * back out of the answer text, which is for people.
   */
  const resolvedListeners: ((request: InboxRequest, verdict: Verdict) => void)[] = [];
  function onResolved(listener: (request: InboxRequest, verdict: Verdict) => void) {
    resolvedListeners.push(listener);
  }

  /**
   * Board Core files a todo on an Agent's behalf, from something the Agent did
   * (a write-back heading, a PR in review).
   * `source` says where it came from; `once` keeps one open todo per source + Ticket.
   * Input is built by Board Core, not taken from the Agent as is.
   */
  function fileForAgent(agentId: string, input: FiledInput): InboxRequest {
    return file(agentId, input);
  }

  /** Board Core files a todo of its own, with no Agent behind it (e.g. ทดสอบบน staging after a merge). */
  function fileForBoard(input: Omit<FiledInput, "blocking">): InboxRequest {
    return file(null, input);
  }

  function file(agentId: string | null, input: FiledInput): InboxRequest {
    if (input.once) {
      const open = db
        .query("SELECT id FROM requests WHERE status = 'open' AND source = ? AND ticket_ref = ?")
        .get(input.source, input.ticket) as { id: number } | null;
      if (open) return get(open.id);
    }
    const request = get(
      insert({
        type: input.type,
        project: input.project,
        ticket: input.ticket,
        title: clipText(input.title, MAX_TITLE),
        detail: clipText(input.detail, MAX_TEXT),
        where: input.where ?? {},
        options: input.options ?? [],
        checklist: [],
        blocking: agentId !== null && input.blocking === true,
        agentId,
        source: input.source,
      }),
    );
    board.changes.publish({
      type: "todo.created",
      project: request.project,
      data: request,
      toast: input.toast ?? `${request.agent?.name ?? "Agent"} ขอให้ยืนยัน: ${request.title}`,
    });
    if (agentId !== null && request.blocking) desk.setWorkState(agentId, "waiting", `รอคุณ: ${request.title}`);
    return request;
  }

  /**
   * Board Core closes a todo that no longer means anything (e.g. its Ticket moved on),
   * with `answer` saying why. Listeners still hear about it.
   */
  function dismiss(id: number, answer: string): InboxRequest {
    return close(requireOpen(id), answer).request;
  }

  /** Open todos filed for one Ticket (any source). */
  function openForTicket(ref: string): InboxRequest[] {
    const rows = db.query(`${SELECT} WHERE r.status = 'open' AND r.ticket_ref = ? ORDER BY r.id`).all(ref) as RequestRow[];
    return rows.map(toRequest);
  }

  type Fields = ReturnType<typeof normalize>;

  function insert(f: Fields & { agentId: string | null; source?: string | null }): number {
    const result = db
      .query(
        `INSERT INTO requests (type, agent_id, project_code, ticket_ref, title, detail, where_json, options_json,
                               checklist_json, blocking, source, created_at)
         VALUES ($type, $agent, $project, $ticket, $title, $detail, $where, $options, $checklist, $blocking, $source, $at)`,
      )
      .run({
        source: f.source ?? null,
        type: f.type,
        agent: f.agentId,
        project: f.project,
        ticket: f.ticket,
        title: f.title,
        detail: f.detail,
        where: JSON.stringify(f.where),
        options: JSON.stringify(f.options),
        checklist: JSON.stringify(f.checklist),
        blocking: f.blocking ? 1 : 0,
        at: now().toISOString(),
      });
    return Number(result.lastInsertRowid);
  }

  function normalize(input: RequestInput, opts: { projectRequired: boolean }) {
    rejectUnknownKeys(input, REQUEST_KEYS, "request");
    const type = oneOf(input.type, REQUEST_TYPES, "type");
    const project =
      input.project === undefined || input.project === null || input.project === ""
        ? opts.projectRequired
          ? requireText(input.project, "project", 32)
          : null
        : board.getProject(requireText(input.project, "project", 32)).code;
    const ticket = optionalTicket(input.ticket, project);
    if (ticket) {
      try {
        board.getTicket(ticket);
      } catch {
        throw new BoardError("invalid", `ไม่พบ Ticket ${ticket}`);
      }
    }
    const title = requireText(input.title, "title", MAX_TITLE);
    const detail = input.detail === undefined || input.detail === null ? "" : optionalText(input.detail, "detail", MAX_TEXT);
    const where = normalizeWhere(type, input.where);
    const options = normalizeOptions(type, input.options);
    const checklist = normalizeChecklist(type, input.checklist);
    if (input.blocking !== undefined && typeof input.blocking !== "boolean") {
      throw new BoardError("invalid", "blocking ต้องเป็น true / false");
    }
    return { type, project: project as string, ticket, title, detail, where, options, checklist, blocking: input.blocking === true };
  }

  /** Open todo counts for the "รอคุณ" number, card chips and Attention. */
  function summary(): InboxSummary {
    const rows = db
      .query(
        `SELECT project_code, COUNT(*) AS open, SUM(blocking) AS blocking
         FROM requests WHERE status = 'open' GROUP BY project_code`,
      )
      .all() as { project_code: string | null; open: number; blocking: number }[];
    const out: InboxSummary = { open: 0, blocking: 0, byProject: {} };
    for (const r of rows) {
      out.open += r.open;
      out.blocking += r.blocking;
      if (r.project_code) out.byProject[r.project_code] = { open: r.open, blocking: r.blocking };
    }
    return out;
  }

  return {
    get,
    list,
    summary,
    requestFromAgent,
    addOwnTodo,
    resolve,
    cancel,
    remove,
    checkItem,
    fileForAgent,
    fileForBoard,
    dismiss,
    openForTicket,
    isBlocked,
    onResolved,
  };
}

function clipText(s: string, max: number): string {
  const t = s.trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

const SELECT = `
  SELECT r.*, g.name AS agent_name, g.kind AS agent_kind
  FROM requests r LEFT JOIN agents g ON g.id = r.agent_id`;

function toRequest(row: RequestRow): InboxRequest {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    project: row.project_code,
    ticket: row.ticket_ref,
    title: row.title,
    detail: row.detail,
    where: JSON.parse(row.where_json),
    options: JSON.parse(row.options_json),
    checklist: JSON.parse(row.checklist_json),
    blocking: row.blocking === 1,
    source: row.source,
    agent: row.agent_id ? { id: row.agent_id, name: row.agent_name ?? "Agent", kind: row.agent_kind ?? "custom" } : null,
    answer: row.answer,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  };
}

/* ===== Validation ===== */

function normalizeWhere(type: RequestType, value: unknown): RequestWhere {
  if (value === undefined || value === null) value = {};
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new BoardError("invalid", "where ต้องเป็น object { file, variable, url, place }");
  }
  const raw = value as Record<string, unknown>;
  rejectUnknownKeys(raw, WHERE_KEYS, "where");
  const where: RequestWhere = {};
  for (const key of ["file", "url", "place"] as const) {
    if (raw[key] !== undefined && raw[key] !== null && raw[key] !== "") where[key] = requireText(raw[key], `where.${key}`, 500);
  }
  if (where.url && !/^https?:\/\//i.test(where.url)) throw new BoardError("invalid", "where.url ต้องขึ้นต้นด้วย http:// หรือ https://");

  if (type === "secret") {
    const variable = secretVariable(raw);
    if (!where.file) throw new BoardError("invalid", "todo ใส่ key ต้องบอกไฟล์ที่ต้องกรอก (where.file)");
    where.variable = variable;
    where.line = `${variable}=`;
  } else if (raw.variable !== undefined || raw.line !== undefined) {
    throw new BoardError("invalid", "where.variable / where.line ใช้กับ todo ใส่ key เท่านั้น");
  }
  if (type === "login" && !where.url) throw new BoardError("invalid", "todo ล็อกอินต้องมีลิงก์ปลายทาง (where.url)");
  return where;
}

/**
 * A secret request names the variable; it never carries its value.
 * `line` is accepted only as `NAME=` with nothing after the `=`.
 */
function secretVariable(raw: Record<string, unknown>): string {
  let name: string | undefined;
  if (raw.line !== undefined) {
    const line = requireText(raw.line, "where.line", 200);
    const m = /^([^=\s]+)\s*=\s*(.*)$/.exec(line);
    if (!m) throw new BoardError("invalid", "where.line ต้องเป็นรูปแบบ NAME=");
    if (m[2] !== "") {
      throw new BoardError("invalid", "บอร์ดไม่รับค่าความลับ — ส่งแค่ชื่อตัวแปร (NAME=) แล้วให้เจ้าของไปกรอกเอง");
    }
    name = m[1];
  }
  if (raw.variable !== undefined) {
    const variable = requireText(raw.variable, "where.variable", 120);
    if (name !== undefined && name !== variable) throw new BoardError("invalid", "where.variable กับ where.line ไม่ตรงกัน");
    name = variable;
  }
  if (name === undefined) throw new BoardError("invalid", "todo ใส่ key ต้องบอกชื่อตัวแปร (where.variable)");
  if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(name)) {
    throw new BoardError("invalid", "where.variable ต้องเป็นชื่อตัวแปร เช่น BANK_SANDBOX_API_KEY");
  }
  return name;
}

function normalizeOptions(type: RequestType, value: unknown): RequestOption[] {
  if (type !== "decision") {
    if (value !== undefined && value !== null) throw new BoardError("invalid", "options ใช้กับ todo ตัดสินใจเท่านั้น");
    return [];
  }
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_ITEMS) {
    throw new BoardError("invalid", "todo ตัดสินใจต้องมีตัวเลือกอย่างน้อย 2 ข้อ (options)");
  }
  const options = value.map((o, i): RequestOption => {
    if (typeof o === "string") return { label: requireText(o, `options[${i}]`, 300), recommended: false };
    if (typeof o === "object" && o !== null && !Array.isArray(o)) {
      rejectUnknownKeys(o as Record<string, unknown>, ["label", "recommended"], `options[${i}]`);
      const rec = (o as any).recommended;
      if (rec !== undefined && typeof rec !== "boolean") throw new BoardError("invalid", `options[${i}].recommended ต้องเป็น true / false`);
      return { label: requireText((o as any).label, `options[${i}].label`, 300), recommended: rec === true };
    }
    throw new BoardError("invalid", `options[${i}] ต้องเป็นข้อความหรือ { label, recommended }`);
  });
  if (options.filter((o) => o.recommended).length > 1) throw new BoardError("invalid", "แนะนำได้ตัวเลือกเดียว");
  return options;
}

function normalizeChecklist(type: RequestType, value: unknown): ChecklistItem[] {
  if (value === undefined || value === null) return [];
  if (type !== "manual") throw new BoardError("invalid", "checklist ใช้กับ todo ทำแทนเท่านั้น");
  if (!Array.isArray(value) || value.length > MAX_ITEMS) throw new BoardError("invalid", `checklist ต้องเป็นรายการข้อความ (ไม่เกิน ${MAX_ITEMS})`);
  return value.map((t, i) => ({ text: requireText(t, `checklist[${i}]`, 300), done: false }));
}

function optionalTicket(value: unknown, project: string | null): string | null {
  if (value === undefined || value === null || value === "") return null;
  const ref = requireText(value, "ticket", 40).toUpperCase();
  const m = /^([A-Z0-9]+(?:-[A-Z0-9]+)*)-(\d+)$/.exec(ref);
  if (!m) throw new BoardError("invalid", "ticket ต้องเป็น ref เช่น PAY-GW-6");
  if (project && m[1] !== project) throw new BoardError("invalid", `ticket ${ref} ไม่ใช่ของระบบ ${project}`);
  return ref;
}

export function rejectUnknownKeys(obj: Record<string, unknown>, allowed: string[], what: string) {
  const extra = Object.keys(obj).filter((k) => !allowed.includes(k));
  if (extra.length) {
    throw new BoardError(
      "invalid",
      `${what} ไม่รับช่อง ${extra.join(", ")} — บอร์ดไม่รับค่าความลับใด ๆ (key / รหัสผ่าน / OTP)`,
    );
  }
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new BoardError("invalid", `${field} ต้องเป็นหนึ่งใน: ${allowed.join(", ")}`);
  }
  return value as T;
}

