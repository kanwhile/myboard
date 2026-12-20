import type { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import {
  BoardError,
  HEALTHS,
  PHASES,
  TICKET_TYPES,
  compareBoardOrder,
  matchesFilter,
  type Actor,
  type Health,
  type Links,
  type Phase,
  type Project,
  type ProjectFilter,
  type Ticket,
  type TicketType,
} from "./domain.ts";
import { createTicketRules } from "./tickets.ts";
import { currentSprintRow, findSprintRow } from "./sprint-lookup.ts";
import { OFFLINE_AFTER_MS } from "./runner-protocol.ts";
import { createAttachmentRules } from "./attachments.ts";
import { createChangeFeed, type ChangeFeed } from "./changes.ts";

/**
 * Board Core — the one module that owns the domain rules.
 * REST (and later MCP) are thin adapters that call into this and map
 * `BoardError` kinds onto their own status codes.
 */

/** A ระบบ is "นิ่ง" once it has gone this many days without an update. */
export const STALE_AFTER_DAYS = 7;
const NEVER_STALE: readonly Phase[] = ["Deployed / Live", "Maintenance / On Hold"];

export type ProjectInput = {
  code: string;
  name: string;
  category?: string;
  phase?: Phase;
  health?: Health;
  nextFocus?: string;
  blocker?: string;
  stack?: string[];
  links?: Partial<Links>;
  repoPath?: string;
  startDate?: string | null;
  targetDate?: string | null;
};

export type ProjectPatch = Partial<Omit<ProjectInput, "code">>;

/** Longest allowed ระบบ code; Ticket refs are `<code>-<n>`, so keep it short. */
export const MAX_CODE_LENGTH = 16;

// BoardError lives in domain.ts (shared input checks need it); re-exported for the adapters.
export { BoardError, type BoardErrorKind } from "./domain.ts";
import { clip } from "./domain.ts";
export { clip };

export type Board = ReturnType<typeof createBoard>;

type ProjectRow = {
  code: string;
  name: string;
  category: string;
  phase: Phase;
  health: Health;
  next_focus: string;
  blocker: string;
  stack: string;
  links: string;
  repo_path: string;
  start_date: string | null;
  target_date: string | null;
  created_at: string;
  updated_at: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Ticket list filters as the owner or an Agent sends them; see `readTicketFilter`. */
export type RawTicketFilter = { sprint?: unknown; type?: unknown; assignee?: unknown };

/** A read Ticket filter: a field left out keeps every Ticket, null keeps those without one. */
type TicketFilter = { sprint?: number | null; type?: TicketType | null; assignee?: string | null };

/** A filter value was sent: not absent, null or blank. */
export function hasValue(value: unknown): boolean {
  return value !== undefined && value !== null && String(value).trim() !== "";
}

function filterText(value: unknown, field: string): string {
  if (typeof value !== "string") throw new BoardError("invalid", `${field} ต้องเป็นข้อความ`);
  return value.trim();
}

/**
 * Where the board writes the owner's edits so they show in the ระบบ's Activity.
 * The server wires this to the Agent desk's `recordActivity`.
 */
export type ActivityRecorder = (entry: { project: string; text: string }) => void;

export type BoardOptions = {
  /** Every write publishes here; see changes.ts. */
  changes?: ChangeFeed;
  /** A เครื่อง not seen for longer than this is not connected, and its unfinished run shows as `lost` (tests shrink it). */
  offlineAfterMs?: number;
};

export function createBoard(
  db: Database,
  now: () => Date = () => new Date(),
  recordActivity: ActivityRecorder = () => {},
  options: BoardOptions = {},
) {
  const changes = options.changes ?? createChangeFeed(now);
  // The one place the default lives; machines.ts is handed this same value (`board.offlineAfterMs`).
  const offlineAfterMs = options.offlineAfterMs ?? OFFLINE_AFTER_MS;
  const tickets = createTicketRules(db, now, recordActivity, offlineAfterMs);
  const attachments = createAttachmentRules(db, now, recordActivity);

  /** An attachment write changes its Ticket: push the Ticket (and its ระบบ) like any other edit. */
  function attachmentChanged<T extends { ref: string }>(result: T): T {
    ticketChanged("ticket.updated", tickets.getTicket(result.ref));
    return result;
  }

  function toProject(row: ProjectRow): Project {
    const daysSinceUpdate = Math.max(
      0,
      Math.floor((now().getTime() - Date.parse(row.updated_at)) / DAY_MS),
    );
    return {
      code: row.code,
      name: row.name,
      category: row.category,
      phase: row.phase,
      health: row.health,
      nextFocus: row.next_focus,
      blocker: row.blocker,
      stack: JSON.parse(row.stack),
      links: JSON.parse(row.links),
      repoPath: row.repo_path,
      startDate: row.start_date,
      targetDate: row.target_date,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      daysSinceUpdate,
      stale: daysSinceUpdate >= STALE_AFTER_DAYS && !NEVER_STALE.includes(row.phase),
      tickets: tickets.summarize(row.code),
    };
  }

  function findRow(code: string): ProjectRow | null {
    return db
      .query("SELECT * FROM projects WHERE code = ?")
      .get(normalizeCode(code)) as ProjectRow | null;
  }

  function getProject(code: string): Project {
    const row = findRow(code);
    if (!row) throw projectNotFound(code);
    return toProject(row);
  }

  function listProjects(filter: ProjectFilter = {}): Project[] {
    const rows = db.query("SELECT * FROM projects ORDER BY id").all() as ProjectRow[];
    return rows.map(toProject).filter((p) => matchesFilter(p, filter));
  }

  function createProject(input: ProjectInput): Project {
    const code = normalizeCode(requireString(input.code, "code"));
    if (!/^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(code)) {
      throw new BoardError("invalid", "code ใช้ได้เฉพาะ A-Z, 0-9 และ - (เช่น INV-POS)");
    }
    if (code.length > MAX_CODE_LENGTH) {
      throw new BoardError("invalid", `code ยาวได้ไม่เกิน ${MAX_CODE_LENGTH} ตัวอักษร`);
    }
    if (findRow(code)) throw new BoardError("conflict", `มีระบบรหัส ${code} อยู่แล้ว`);

    const stamp = now().toISOString();
    const fields = normalizeFields({
      phase: "Idea / Scoping",
      health: "On Track",
      ...input,
      name: requireString(input.name, "name"),
    });

    db.query(
      `INSERT INTO projects (code, name, category, phase, health, next_focus, blocker, stack, links, repo_path,
                             start_date, target_date, created_at, updated_at)
       VALUES ($code, $name, $category, $phase, $health, $nextFocus, $blocker, $stack, $links, $repoPath,
               $startDate, $targetDate, $createdAt, $updatedAt)`,
    ).run({
      code,
      name: fields.name ?? "",
      category: fields.category ?? "",
      phase: fields.phase!,
      health: fields.health!,
      nextFocus: fields.nextFocus ?? "",
      blocker: fields.blocker ?? "",
      stack: JSON.stringify(fields.stack ?? []),
      links: JSON.stringify(fields.links ?? emptyLinks()),
      repoPath: fields.repoPath ?? "",
      startDate: fields.startDate ?? null,
      targetDate: fields.targetDate ?? null,
      createdAt: stamp,
      updatedAt: stamp,
    });
    const project = getProject(code);
    changes.publish({ type: "project.created", project: code, data: project });
    return project;
  }

  /**
   * Edit a ระบบ. Pass `actor: "owner"` for the owner's own edits: what changed is
   * written to the ระบบ's Activity. Agent edits go through the desk, which logs them itself.
   */
  function updateProject(
    code: string,
    patch: ProjectPatch & { code?: unknown; updatedAt?: unknown },
    actor?: Actor,
  ): Project {
    const row = findRow(code);
    if (!row) throw projectNotFound(code);
    if (patch.code !== undefined && normalizeCode(String(patch.code)) !== row.code) {
      throw new BoardError("invalid", "เปลี่ยน code ของระบบไม่ได้ (Ticket อ้างอิงด้วย code)");
    }
    if (patch.updatedAt !== undefined) {
      throw new BoardError("invalid", "updatedAt ถูกตั้งโดยบอร์ดเอง");
    }

    const fields = normalizeFields(patch, JSON.parse(row.links));
    const columns: Record<string, string | null> = {};
    if (fields.name !== undefined) columns.name = fields.name;
    if (fields.category !== undefined) columns.category = fields.category;
    if (fields.phase !== undefined) columns.phase = fields.phase;
    if (fields.health !== undefined) columns.health = fields.health;
    if (fields.nextFocus !== undefined) columns.next_focus = fields.nextFocus;
    if (fields.blocker !== undefined) columns.blocker = fields.blocker;
    if (fields.stack !== undefined) columns.stack = JSON.stringify(fields.stack);
    if (fields.links !== undefined) columns.links = JSON.stringify(fields.links);
    if (fields.repoPath !== undefined) columns.repo_path = fields.repoPath;
    if (fields.startDate !== undefined) columns.start_date = fields.startDate;
    if (fields.targetDate !== undefined) columns.target_date = fields.targetDate;
    columns.updated_at = now().toISOString();

    const names = Object.keys(columns);
    db.query(`UPDATE projects SET ${names.map((n) => `${n} = $${n}`).join(", ")} WHERE code = $code`).run({
      ...columns,
      code: row.code,
    });
    if (actor === "owner") {
      const text = describeProjectEdit(row, fields);
      if (text) recordActivity({ project: row.code, text });
    }
    const project = getProject(row.code);
    changes.publish({ type: "project.updated", project: row.code, data: project });
    return project;
  }

  /**
   * "บันทึก Check-in วันนี้" from Attention Needed: the owner looked at the ระบบ
   * today. Refreshes its last update (so it is no longer นิ่ง) and logs Activity.
   */
  function checkIn(code: string): Project {
    const row = findRow(code);
    if (!row) throw projectNotFound(code);
    db.query("UPDATE projects SET updated_at = ? WHERE code = ?").run(now().toISOString(), row.code);
    recordActivity({ project: row.code, text: "บันทึก Check-in วันนี้" });
    const project = getProject(row.code);
    changes.publish({ type: "project.updated", project: row.code, data: project });
    return project;
  }

  /** "ปลดล็อกเป็น On Track" from Attention Needed: clear the Blocker and set On Track. */
  function unblock(code: string): Project {
    const row = findRow(code);
    if (!row) throw projectNotFound(code);
    db.query("UPDATE projects SET health = 'On Track', blocker = '', updated_at = ? WHERE code = ?").run(
      now().toISOString(),
      row.code,
    );
    const text = ["ปลดล็อกเป็น On Track", row.blocker ? "เคลียร์ Blocker แล้ว" : ""].filter(Boolean).join(" · ");
    recordActivity({ project: row.code, text });
    const project = getProject(row.code);
    changes.publish({ type: "project.updated", project: row.code, data: project });
    return project;
  }

  /**
   * Read the sprint / type / assignee filters of a Ticket list; a blank one keeps
   * every Ticket. `sprint` is an id, exact name or "current"; `assignee` is the
   * whole name in any case. With `none` (the REST), "none" keeps the Tickets
   * without that field. Returns null when nothing can match: "current" while no
   * Sprint is active.
   */
  function readTicketFilter(raw: RawTicketFilter, opts: { none: boolean }): TicketFilter | null {
    const out: TicketFilter = {};
    const none = (v: string) => opts.none && v === "none";
    if (hasValue(raw.sprint)) {
      const ref = String(raw.sprint).trim();
      if (none(ref)) out.sprint = null;
      else if (ref === "current") {
        const row = currentSprintRow(db);
        if (!row) return null;
        out.sprint = row.id;
      } else out.sprint = findSprintRow(db, ref).id;
    }
    if (hasValue(raw.type)) {
      const type = filterText(raw.type, "type");
      if (none(type)) out.type = null;
      else if ((TICKET_TYPES as readonly string[]).includes(type)) out.type = type as TicketType;
      else throw new BoardError("invalid", `type ต้องเป็นหนึ่งใน ${TICKET_TYPES.join(", ")}${opts.none ? " หรือ none" : ""}`);
    }
    if (hasValue(raw.assignee)) {
      const assignee = filterText(raw.assignee, "assignee");
      out.assignee = none(assignee) ? null : assignee.toLowerCase();
    }
    return out;
  }

  /** `list` cut down to what `raw` asks for (see `readTicketFilter`), in the order given. */
  function filterTickets(list: Ticket[], raw: RawTicketFilter, opts: { none: boolean }): Ticket[] {
    const f = readTicketFilter(raw, opts);
    if (!f) return [];
    return list.filter(
      (t) =>
        (f.sprint === undefined || (t.sprint?.id ?? null) === f.sprint) &&
        (f.type === undefined || t.type === f.type) &&
        (f.assignee === undefined || (f.assignee === null ? t.by === "" : t.by.toLowerCase() === f.assignee)),
    );
  }

  /**
   * The หน้า Sprint's list: every Ticket of every ระบบ (or `project`) in board
   * order (`compareBoardOrder`), through `filterTickets` with "none" allowed.
   */
  function listBoardTickets(filter: RawTicketFilter & { project?: string | null }): Ticket[] {
    const code = hasValue(filter.project) ? String(filter.project).trim() : null;
    return filterTickets(tickets.listAll(code), filter, { none: true }).sort(compareBoardOrder);
  }

  /** A Ticket write also moves its ระบบ (progress, "อัปเดตล่าสุด"); push both. */
  function ticketChanged(type: "ticket.created" | "ticket.updated" | "ticket.deleted", ticket: Ticket): Ticket {
    changes.publish({ type, project: ticket.project, data: ticket });
    changes.publish({ type: "project.updated", project: ticket.project, data: getProject(ticket.project) });
    return ticket;
  }

  return {
    listProjects,
    getProject,
    createProject,
    updateProject,
    checkIn,
    unblock,
    listTickets: tickets.listTickets,
    listTicketsByStatus: tickets.listByStatus,
    listBoardTickets,
    filterTickets,
    getTicket: tickets.getTicket,
    createTicket: (...args: Parameters<typeof tickets.createTicket>) =>
      ticketChanged("ticket.created", tickets.createTicket(...args)),
    updateTicket: (...args: Parameters<typeof tickets.updateTicket>) =>
      ticketChanged("ticket.updated", tickets.updateTicket(...args)),
    recordTicketWork: (...args: Parameters<typeof tickets.recordWork>) =>
      ticketChanged("ticket.updated", tickets.recordWork(...args)),
    recordTicketCi: (...args: Parameters<typeof tickets.recordCi>) =>
      ticketChanged("ticket.updated", tickets.recordCi(...args)),
    appendTicketSection: (...args: Parameters<typeof tickets.appendSection>) =>
      ticketChanged("ticket.updated", tickets.appendSection(...args)),
    setTicketQuotaStop: (...args: Parameters<typeof tickets.setQuotaStop>) =>
      ticketChanged("ticket.updated", tickets.setQuotaStop(...args)),
    /** The owner's "ย้ายไปรอบ…" on the UAT Release view: many Tickets to one รอบ UAT. */
    moveTicketsToUatRelease: (body: { refs?: unknown; to?: unknown }) =>
      tickets.moveToUatRelease(body).map((t) => ticketChanged("ticket.updated", t)),
    /** A renamed Sprint: its Tickets show the Sprint's name, so push each again. */
    republishSprintTickets: (sprintId: number) => {
      const refs = db.query("SELECT ref FROM tickets WHERE sprint_id = ? ORDER BY id").all(sprintId) as { ref: string }[];
      for (const { ref } of refs) {
        const ticket = tickets.getTicket(ref);
        changes.publish({ type: "ticket.updated", project: ticket.project, data: ticket });
      }
    },
    /** Only through `sprints.close`, which records the Activity. */
    moveUnfinishedOutOfSprint: (sprintId: number, to: number | null) => {
      const refs = tickets.moveUnfinishedOutOfSprint(sprintId, to);
      for (const ref of refs) ticketChanged("ticket.updated", tickets.getTicket(ref));
      return refs;
    },
    setTicketAgent: tickets.setAgent,
    ticketAgent: tickets.agentOf,
    deleteDraftTicket: (...args: Parameters<typeof tickets.deleteDraft>) =>
      ticketChanged("ticket.deleted", tickets.deleteDraft(...args)),
    /** Any status; only through `runner.deleteTicket`, which knows whether a run holds it. */
    deleteTicket: (...args: Parameters<typeof tickets.deleteTicket>) =>
      ticketChanged("ticket.deleted", tickets.deleteTicket(...args)),
    addTicketAttachment: (...args: Parameters<typeof attachments.add>) => attachmentChanged(attachments.add(...args)),
    removeTicketAttachment: (...args: Parameters<typeof attachments.remove>) =>
      attachmentChanged(attachments.remove(...args)),
    getAttachment: attachments.get,
    readAttachment: attachments.read,
    readTicketAttachment: attachments.readOf,
    changes,
    /** A เครื่อง not seen for longer than this is not connected. */
    offlineAfterMs,
  };
}

/** One Activity line for the fields that actually changed, or "" if none did. */
function describeProjectEdit(before: ProjectRow, after: NormalizedFields): string {
  const parts: string[] = [];
  if (after.phase !== undefined && after.phase !== before.phase) parts.push(`เปลี่ยนเฟสเป็น ${after.phase}`);
  if (after.health !== undefined && after.health !== before.health) parts.push(`เปลี่ยนสุขภาพงานเป็น ${after.health}`);
  if (after.nextFocus !== undefined && after.nextFocus !== before.next_focus) {
    parts.push(`อัปเดตขั้นถัดไป: ${clip(after.nextFocus)}`);
  }
  if (after.blocker !== undefined && after.blocker !== before.blocker) {
    parts.push(after.blocker ? `Blocker: ${clip(after.blocker)}` : "เคลียร์ Blocker แล้ว");
  }
  const other = (
    [
      ["name", "ชื่อ", before.name],
      ["category", "หมวด", before.category],
      ["stack", "stack", JSON.parse(before.stack)],
      ["links", "links", JSON.parse(before.links)],
      ["repoPath", "path ของ repo", before.repo_path],
      ["startDate", "วันเริ่ม", before.start_date],
      ["targetDate", "กำหนดส่ง", before.target_date],
    ] as const
  ).filter(([key, , old]) => after[key] !== undefined && JSON.stringify(after[key]) !== JSON.stringify(old));
  if (other.length) parts.push(`แก้${other.map(([, label]) => label).join(", ")}`);
  return parts.join(" · ");
}


/**
 * Read `?q=&phase=&health=&stale=1` into a ProjectFilter. Empty values filter
 * nothing; an unknown phase or health is rejected rather than matching nothing.
 */
export function parseProjectFilter(params: URLSearchParams): ProjectFilter {
  const filter: ProjectFilter = {};
  const q = params.get("q")?.trim();
  if (q) filter.q = q;
  const phase = params.get("phase");
  if (phase) {
    if (!PHASES.includes(phase as Phase)) throw new BoardError("invalid", `phase ต้องเป็นหนึ่งใน: ${PHASES.join(", ")}`);
    filter.phase = phase as Phase;
  }
  const health = params.get("health");
  if (health) {
    if (!HEALTHS.includes(health as Health)) {
      throw new BoardError("invalid", `health ต้องเป็นหนึ่งใน: ${HEALTHS.join(", ")}`);
    }
    filter.health = health as Health;
  }
  const stale = params.get("stale");
  if (stale === "1" || stale === "true") filter.stale = true;
  return filter;
}

function projectNotFound(code: string) {
  return new BoardError("not-found", `ไม่พบระบบ ${code}`);
}

function normalizeCode(code: string) {
  return code.trim().toUpperCase();
}

function emptyLinks(): Links {
  return { repo: "", staging: "", prod: "" };
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new BoardError("invalid", `ต้องระบุ ${field}`);
  }
  return value.trim();
}


type NormalizedFields = {
  name?: string;
  category?: string;
  phase?: Phase;
  health?: Health;
  nextFocus?: string;
  blocker?: string;
  stack?: string[];
  links?: Links;
  repoPath?: string;
  startDate?: string | null;
  targetDate?: string | null;
};

/** Validate the editable fields that are present; absent fields stay absent. */
function normalizeFields(input: ProjectPatch, base: Links = emptyLinks()): NormalizedFields {
  const out: NormalizedFields = {};
  if (input.name !== undefined) out.name = requireString(input.name, "name");
  for (const key of ["category", "nextFocus", "blocker"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== "string") throw new BoardError("invalid", `${key} ต้องเป็นข้อความ`);
    out[key] = value.trim();
  }
  if (input.phase !== undefined) {
    if (!PHASES.includes(input.phase)) {
      throw new BoardError("invalid", `phase ต้องเป็นหนึ่งใน: ${PHASES.join(", ")}`);
    }
    out.phase = input.phase;
  }
  if (input.health !== undefined) {
    if (!HEALTHS.includes(input.health)) {
      throw new BoardError("invalid", `health ต้องเป็นหนึ่งใน: ${HEALTHS.join(", ")}`);
    }
    out.health = input.health;
  }
  if (input.stack !== undefined) {
    if (!Array.isArray(input.stack) || input.stack.some((s) => typeof s !== "string")) {
      throw new BoardError("invalid", "stack ต้องเป็นรายการข้อความ");
    }
    out.stack = input.stack.map((s) => s.trim()).filter(Boolean);
  }
  if (input.links !== undefined) {
    if (typeof input.links !== "object" || input.links === null) {
      throw new BoardError("invalid", "links ต้องเป็น object { repo, staging, prod }");
    }
    const links = { ...base };
    for (const key of ["repo", "staging", "prod"] as const) {
      const value = input.links[key];
      if (value === undefined) continue;
      if (typeof value !== "string") throw new BoardError("invalid", `links.${key} ต้องเป็นข้อความ`);
      links[key] = value.trim();
    }
    out.links = links;
  }
  if (input.repoPath !== undefined) out.repoPath = normalizeRepoPath(input.repoPath);
  for (const key of ["startDate", "targetDate"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (value === null || value === "") {
      out[key] = null;
      continue;
    }
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
      throw new BoardError("invalid", `${key} ต้องเป็นวันที่แบบ YYYY-MM-DD`);
    }
    out[key] = value;
  }
  return out;
}

/** The top folder of a git repo on this machine; `~/` is expanded, "" clears it. */
function normalizeRepoPath(value: unknown): string {
  if (typeof value !== "string") throw new BoardError("invalid", "repoPath ต้องเป็นข้อความ");
  const typed = value.trim();
  if (!typed) return "";
  const path = typed.startsWith("~/") ? join(homedir(), typed.slice(2)) : typed;
  if (!isAbsolute(path)) throw new BoardError("invalid", "path ของ repo ต้องเป็น path เต็ม เช่น ~/Sites/inv-pos");
  if (!existsSync(join(path, ".git"))) throw new BoardError("invalid", `ไม่พบ git repo ที่ ${path}`);
  return resolve(path);
}
