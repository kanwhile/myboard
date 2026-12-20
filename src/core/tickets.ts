import type { Database } from "bun:sqlite";
import { BoardError, clip, type ActivityRecorder } from "./board.ts";
import {
  optionalText,
  requireText,
  parseRelease,
  releaseField,
  RELEASE_PREFIX,
  PRIORITIES,
  SECTION,
  SEVERITIES,
  TICKET_STATUSES,
  TICKET_TYPES,
  type AcItem,
  type ReleaseKind,
  type Severity,
  type TicketType,
  type Actor,
  type CiState,
  type PickStep,
  type PrState,
  type Priority,
  type TicketPr,
  type Ticket,
  type TicketEvent,
  type TicketSection,
  type TicketStatus,
  type TicketSummary,
} from "./domain.ts";
import { attachmentsOf } from "./attachments.ts";
import { latestRunOf } from "./runs.ts";
import { openSprintRow } from "./sprint-lookup.ts";

/**
 * Ticket rules for Board Core: refs, fields, status changes and the
 * progress / bucket numbers shown on each ระบบ. Reached through `createBoard`.
 */

export type TicketInput = {
  title: string;
  detail?: string;
  ac?: (string | { text: string; done?: boolean })[];
  priority?: Priority;
  blockedBy?: string[];
  status?: TicketStatus;
  by?: string;
  /** Sprint id, exact name or "current"; null = in no Sprint. A closed Sprint is refused. */
  sprint?: number | string | null;
  uatRelease?: string | null;
  prodRelease?: string | null;
  severity?: Severity | null;
  type?: TicketType | null;
};

export type TicketPatch = Partial<TicketInput>;

/**
 * The Sprint Board fields an Agent sets by name (create_plan, revise_plan,
 * set_card_fields). `assignee` is the Ticket's `by`; see `cardFieldPatch`.
 */
export const CARD_FIELDS = ["sprint", "uatRelease", "prodRelease", "severity", "type", "assignee"] as const;

/**
 * The patch for the CARD_FIELDS present in `input`: `assignee` becomes `by`
 * (null clears it), the rest pass through for `fieldColumns` to check.
 * `label` prefixes the field name in errors, e.g. `tickets[0].`.
 */
export function cardFieldPatch(input: Record<string, unknown>, label = ""): TicketPatch {
  const patch: Record<string, unknown> = {};
  for (const key of CARD_FIELDS) {
    if (input[key] === undefined) continue;
    if (key === "assignee") patch.by = optionalText(input.assignee, `${label}assignee`, MAX_ASSIGNEE);
    else patch[key] = input[key];
  }
  return patch as TicketPatch;
}

const MAX_ASSIGNEE = 200;

/** The Sprint Board fields of a Ticket, as columns, for the ones present in `input` (null clears). */
type FieldColumns = {
  sprint_id?: number | null;
  uat_release?: string | null;
  prod_release?: string | null;
  severity?: Severity | null;
  type?: TicketType | null;
};

/** pick-task's report on its work; absent fields stay as they are. */
export type WorkReport = {
  branch?: string;
  worktree?: string;
  tab?: string;
  model?: string;
  step?: PickStep;
  pr?: TicketPr;
  /** The board's alone (never from an Agent): the fix round's branch, "" = none. */
  uatBranch?: string;
};

const DEFAULT_PRIORITY: Priority = "P2";

type TicketRow = {
  id: number;
  project_code: string;
  ref: string;
  title: string;
  detail: string;
  ac: string;
  priority: Priority;
  blocked_by: string;
  status: TicketStatus;
  planned_by: string;
  plan_id: number | null;
  assignee: string;
  created_at: string;
  updated_at: string;
  branch: string;
  worktree: string;
  tab: string;
  step: PickStep | null;
  model: string;
  pr_number: number | null;
  pr_state: PrState | null;
  pr_url: string;
  pr_ci: CiState | null;
  quota_stop_at: string | null;
  uat_branch: string;
  sprint_id: number | null;
  sprint_name: string | null;
  uat_release: string | null;
  prod_release: string | null;
  severity: Severity | null;
  type: TicketType | null;
};

type EventRow = { at: string; actor: Actor; from_status: TicketStatus | null; to_status: TicketStatus };

const SELECT_TICKET = `SELECT t.*, p.code AS project_code, s.name AS sprint_name
  FROM tickets t JOIN projects p ON p.id = t.project_id LEFT JOIN sprints s ON s.id = t.sprint_id`;

export function createTicketRules(
  db: Database,
  now: () => Date,
  recordActivity: ActivityRecorder,
  /** A เครื่อง not seen for this long is not connected: its unfinished run shows as `lost`. */
  offlineAfterMs: number,
) {
  function projectRow(code: string): { id: number; code: string; ticket_seq: number } {
    const row = db
      .query("SELECT id, code, ticket_seq FROM projects WHERE code = ?")
      .get(code.trim().toUpperCase()) as { id: number; code: string; ticket_seq: number } | null;
    if (!row) throw new BoardError("not-found", `ไม่พบระบบ ${code}`);
    return row;
  }

  function findRow(ref: string): TicketRow | null {
    return db.query(`${SELECT_TICKET} WHERE t.ref = ?`).get(ref.trim().toUpperCase()) as TicketRow | null;
  }

  function requireRow(ref: string): TicketRow {
    const row = findRow(ref);
    if (!row) throw new BoardError("not-found", `ไม่พบ Ticket ${ref}`);
    return row;
  }

  function toTicket(row: TicketRow): Ticket {
    const blockedBy: string[] = JSON.parse(row.blocked_by);
    const events = db
      .query("SELECT at, actor, from_status, to_status FROM ticket_events WHERE ticket_id = ? ORDER BY id")
      .all(row.id) as EventRow[];
    const sections = db
      .query("SELECT heading, body, author AS by, at FROM ticket_sections WHERE ticket_id = ? ORDER BY id")
      .all(row.id) as TicketSection[];
    const quotaNote = sections.findLast((s) => s.heading === SECTION.quotaStop)?.body ?? "";
    return {
      ref: row.ref,
      project: row.project_code,
      title: row.title,
      detail: row.detail,
      ac: JSON.parse(row.ac),
      priority: row.priority,
      blockedBy,
      blocked: blockedBy.some((ref) => findRow(ref)?.status !== "done"),
      status: row.status,
      plannedBy: row.planned_by,
      planId: row.plan_id,
      by: row.assignee,
      sprint: row.sprint_id === null || row.sprint_name === null ? null : { id: row.sprint_id, name: row.sprint_name },
      uatRelease: row.uat_release,
      prodRelease: row.prod_release,
      severity: row.severity,
      type: row.type,
      branch: row.branch,
      worktree: row.worktree,
      tab: row.tab,
      model: row.model,
      step: row.step,
      uatBranch: row.uat_branch || null,
      pr: row.pr_number === null ? null : { number: row.pr_number, state: row.pr_state!, url: row.pr_url },
      ci: row.pr_number === null ? null : row.pr_ci,
      sections,
      attachments: attachmentsOf(db, row.id),
      quotaStop: row.quota_stop_at ? { at: row.quota_stop_at, note: quotaNote } : null,
      run: latestRunOf(db, row.id, now(), offlineAfterMs),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      history: events.map(
        (e): TicketEvent => ({ at: e.at, actor: e.actor, from: e.from_status, to: e.to_status }),
      ),
    };
  }

  function touchProject(projectId: number, stamp: string) {
    db.query("UPDATE projects SET updated_at = ? WHERE id = ?").run(stamp, projectId);
  }

  function recordStatus(ticketId: number, actor: Actor, from: TicketStatus | null, to: TicketStatus, at: string) {
    db.query(
      "INSERT INTO ticket_events (ticket_id, at, actor, from_status, to_status) VALUES (?, ?, ?, ?, ?)",
    ).run(ticketId, at, actor, from, to);
  }

  function getTicket(ref: string): Ticket {
    return toTicket(requireRow(ref));
  }

  /** Every Ticket of every ระบบ (or one), oldest first. */
  function listAll(code?: string | null): Ticket[] {
    const project = code ? projectRow(code) : null;
    const rows = db
      .query(`${SELECT_TICKET} WHERE ($project IS NULL OR t.project_id = $project) ORDER BY t.id`)
      .all({ project: project?.id ?? null }) as TicketRow[];
    return rows.map(toTicket);
  }

  function listTickets(code: string): Ticket[] {
    const project = projectRow(code);
    const rows = db.query(`${SELECT_TICKET} WHERE t.project_id = ? ORDER BY t.id`).all(project.id) as TicketRow[];
    return rows.map(toTicket);
  }

  /**
   * Tickets in one status across every ระบบ (or one). `queued` comes in queue
   * order: priority first (P1 before P3), then the order they were approved
   * (the latest move into `queued`). Others come oldest first.
   */
  function listByStatus(status: TicketStatus, code?: string | null): Ticket[] {
    const project = code ? projectRow(code) : null;
    const rows = db
      .query(
        `${SELECT_TICKET}
         WHERE t.status = $status AND ($project IS NULL OR t.project_id = $project)
         ORDER BY CASE WHEN t.status = 'queued' THEN t.priority END,
                  CASE WHEN t.status = 'queued' THEN
                    (SELECT MAX(e.id) FROM ticket_events e WHERE e.ticket_id = t.id AND e.to_status = 'queued')
                  END,
                  t.id`,
      )
      .all({ status: normalizeStatus(status), project: project?.id ?? null }) as TicketRow[];
    return rows.map(toTicket);
  }

  function summarize(projectCode: string): TicketSummary {
    const rows = db
      .query(
        `SELECT t.status, COUNT(*) AS n FROM tickets t JOIN projects p ON p.id = t.project_id
         WHERE p.code = ? GROUP BY t.status`,
      )
      .all(projectCode) as { status: TicketStatus; n: number }[];
    const count = (s: TicketStatus) => rows.find((r) => r.status === s)?.n ?? 0;
    const draft = count("draft");
    const done = count("done");
    const total = rows.reduce((sum, r) => sum + r.n, 0) - draft;
    return {
      total,
      active: count("in-progress") + count("in-review") + count("on-staging") + count("unclear"),
      queued: count("queued"),
      done,
      draft,
      progress: total === 0 ? 0 : Math.round((done / total) * 100),
    };
  }

  /**
   * `actor` other than "owner" is an Agent's name: it becomes plannedBy, and the
   * Agent's own adapter logs Activity (the owner's recorder stays quiet).
   * `planId` ties a draft to its แผน; it is never taken from a request body.
   */
  function createTicket(code: string, input: TicketInput, actor: Actor = "owner", planId: number | null = null): Ticket {
    const project = projectRow(code);
    const title = requireText(input.title, "title");
    const detail = optionalText(input.detail, "detail");
    const ac = input.ac === undefined ? [] : normalizeAc(input.ac);
    const priority = input.priority === undefined ? DEFAULT_PRIORITY : normalizePriority(input.priority);
    const status = input.status === undefined ? "queued" : normalizeStatus(input.status);
    const by = optionalText(input.by, "by");
    const fields = fieldColumns(input);

    return db.transaction(() => {
      const n = project.ticket_seq + 1;
      const ref = `${project.code}-${n}`;
      const blockedBy = input.blockedBy === undefined ? [] : normalizeBlockedBy(input.blockedBy, ref);
      const stamp = now().toISOString();
      db.query("UPDATE projects SET ticket_seq = ? WHERE id = ?").run(n, project.id);
      const { lastInsertRowid } = db
        .query(
          `INSERT INTO tickets (project_id, ref, title, detail, ac, priority, blocked_by, status,
                                planned_by, assignee, created_at, updated_at, plan_id,
                                sprint_id, uat_release, prod_release, severity, type)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(project.id, ref, title, detail, JSON.stringify(ac), priority, JSON.stringify(blockedBy), status,
          actor, by, stamp, stamp, planId, fields.sprint_id ?? null, fields.uat_release ?? null,
          fields.prod_release ?? null, fields.severity ?? null, fields.type ?? null);
      // New Tickets go to the end of their plan; reordering rewrites plan_order.
      db.query("UPDATE tickets SET plan_order = id WHERE id = ?").run(lastInsertRowid);
      recordStatus(Number(lastInsertRowid), actor, null, status, stamp);
      touchProject(project.id, stamp);
      if (actor === "owner") {
        recordActivity({ project: project.code, text: `เพิ่ม Ticket ${ref} "${clip(title)}" (${status})` });
      }
      return getTicket(ref);
    })();
  }

  function updateTicket(ref: string, patch: TicketPatch & Record<string, unknown>, actor: Actor = "owner"): Ticket {
    const row = requireRow(ref);
    for (const fixed of ["ref", "project", "plannedBy", "createdAt", "updatedAt", "history"]) {
      if (patch[fixed] !== undefined) throw new BoardError("invalid", `แก้ ${fixed} ของ Ticket ไม่ได้`);
    }

    const columns: Record<string, string | number | null> = { ...fieldColumns(patch) };
    if (patch.title !== undefined) columns.title = requireText(patch.title, "title");
    if (patch.detail !== undefined) columns.detail = optionalText(patch.detail, "detail");
    if (patch.ac !== undefined) columns.ac = JSON.stringify(normalizeAc(patch.ac));
    if (patch.priority !== undefined) columns.priority = normalizePriority(patch.priority);
    if (patch.blockedBy !== undefined) columns.blocked_by = JSON.stringify(normalizeBlockedBy(patch.blockedBy, row.ref));
    if (patch.by !== undefined) columns.assignee = optionalText(patch.by, "by");
    const status = patch.status === undefined ? undefined : normalizeStatus(patch.status);
    if (status !== undefined) columns.status = status;

    const before = actor === "owner" ? toTicket(row) : null;
    const stamp = now().toISOString();
    columns.updated_at = stamp;
    db.transaction(() => {
      const names = Object.keys(columns);
      db.query(`UPDATE tickets SET ${names.map((n) => `${n} = $${n}`).join(", ")} WHERE id = $id`).run({
        ...columns,
        id: row.id,
      });
      // The owner may move a Ticket between any two statuses; every move is recorded.
      if (status !== undefined && status !== row.status) {
        recordStatus(row.id, actor, row.status, status, stamp);
        // A quota stop belongs to one run; any move of the Ticket ends it.
        db.query("UPDATE tickets SET quota_stop_at = NULL WHERE id = ?").run(row.id);
        // Done closes a fix round after UAT that was still open (ADR-0008).
        if (status === "done") db.query("UPDATE tickets SET uat_branch = '' WHERE id = ?").run(row.id);
      }
      const project = db.query("SELECT project_id FROM tickets WHERE id = ?").get(row.id) as { project_id: number };
      touchProject(project.project_id, stamp);
      // Only the owner's edits are logged here; an Agent's are logged in its name
      // by the tracker (moves) and `desk.updateTicketAs` (field changes).
      if (actor === "owner") {
        if (status !== undefined && status !== row.status) {
          recordActivity({ project: row.project_code, text: `ย้าย ${row.ref} ${row.status} → ${status}` });
        }
        const edited = describeTicketEdit(row, columns);
        if (edited) recordActivity({ project: row.project_code, text: `แก้ ${row.ref}: ${edited}` });
        for (const text of fieldChanges(before!, toTicket(requireRow(row.ref)))) {
          recordActivity({ project: row.project_code, text });
        }
      }
    })();
    return getTicket(row.ref);
  }

  /**
   * Store what pick-task reports about its work on a Ticket. Values arrive
   * validated by the tracker; Activity is the tracker's job too.
   */
  function recordWork(ref: string, work: WorkReport): Ticket {
    const row = requireRow(ref);
    const columns: Record<string, string | number | null> = {};
    for (const key of ["branch", "worktree", "tab", "model", "step"] as const) {
      if (work[key] !== undefined) columns[key] = work[key]!;
    }
    if (work.uatBranch !== undefined) columns.uat_branch = work.uatBranch;
    if (work.pr !== undefined) {
      columns.pr_number = work.pr.number;
      columns.pr_state = work.pr.state;
      columns.pr_url = work.pr.url;
      // The CI read for another PR says nothing about this one.
      if (work.pr.number !== row.pr_number) columns.pr_ci = null;
    }
    const stamp = now().toISOString();
    columns.updated_at = stamp;
    db.transaction(() => {
      const names = Object.keys(columns);
      db.query(`UPDATE tickets SET ${names.map((n) => `${n} = $${n}`).join(", ")} WHERE id = $id`).run({
        ...columns,
        id: row.id,
      });
      const project = db.query("SELECT project_id FROM tickets WHERE id = ?").get(row.id) as { project_id: number };
      touchProject(project.project_id, stamp);
    })();
    return getTicket(row.ref);
  }

  /**
   * Store the CI of the Ticket's PR as pr-sync read it from GitHub. Not the Ticket's
   * own work, so `updated_at` and the ระบบ's last activity stay as they are.
   */
  function recordCi(ref: string, ci: CiState): Ticket {
    const row = requireRow(ref);
    db.query("UPDATE tickets SET pr_ci = ? WHERE id = ?").run(ci, row.id);
    return getTicket(row.ref);
  }

  /** Keep a write-back under its heading. Validation and side effects are the tracker's. */
  function appendSection(ref: string, heading: string, body: string, actor: Actor): Ticket {
    const row = requireRow(ref);
    const stamp = now().toISOString();
    db.transaction(() => {
      db.query("INSERT INTO ticket_sections (ticket_id, at, author, heading, body) VALUES (?, ?, ?, ?, ?)").run(
        row.id,
        stamp,
        actor,
        heading,
        body,
      );
      db.query("UPDATE tickets SET updated_at = ? WHERE id = ?").run(stamp, row.id);
      const project = db.query("SELECT project_id FROM tickets WHERE id = ?").get(row.id) as { project_id: number };
      touchProject(project.project_id, stamp);
    })();
    return getTicket(row.ref);
  }

  /** Mark (or clear) the Ticket as stopped for quota. */
  function setQuotaStop(ref: string, stopped: boolean): Ticket {
    const row = requireRow(ref);
    db.query("UPDATE tickets SET quota_stop_at = ? WHERE id = ?").run(stopped ? now().toISOString() : null, row.id);
    return getTicket(row.ref);
  }

  /**
   * The Agent that holds the Ticket: the last one that wrote on it through the
   * tracker (status, report, PR, write-back, file). Not part of the Ticket the
   * API shows; `by` stays the free-text ผู้ทำ.
   */
  function setAgent(ref: string, agentId: string) {
    db.query("UPDATE tickets SET agent_id = ? WHERE id = ?").run(agentId, requireRow(ref).id);
  }

  /** The id of the Agent that holds the Ticket, or null when no Agent wrote on it yet. */
  function agentOf(ref: string): string | null {
    return (db.query("SELECT agent_id FROM tickets WHERE id = ?").get(requireRow(ref).id) as { agent_id: string | null }).agent_id;
  }

  /**
   * Remove a draft for good (the owner trims a plan, or a revision replaces it).
   * Only drafts: anything that reached the queue goes through `deleteTicket`.
   */
  function deleteDraft(ref: string, actor: Actor = "owner"): Ticket {
    const ticket = toTicket(requireRow(ref));
    if (ticket.status !== "draft") throw new BoardError("conflict", `${ticket.ref} ไม่ใช่ draft — ลบได้เฉพาะ draft`);
    return erase(ticket, actor === "owner" ? `ลบ Draft ${ticket.ref} "${clip(ticket.title)}"` : null);
  }

  /**
   * The owner removes a Ticket in any status for good. Whether a run still
   * holds it is the runner's to say (`runner.deleteTicket`), not this.
   * Its worktree and branch stay where they are: Activity names the worktree.
   */
  function deleteTicket(ref: string): Ticket {
    const ticket = toTicket(requireRow(ref));
    const kept = ticket.worktree ? ` — worktree ${ticket.worktree} ไม่ได้ลบ` : "";
    return erase(ticket, `ลบ Ticket ${ticket.ref} "${clip(ticket.title)}" (${ticket.status})${kept}`);
  }

  /**
   * The Ticket and everything kept under it go; its ref is never reused, and
   * other Tickets stop waiting on it. Notes and todos that name it keep the ref.
   */
  function erase(ticket: Ticket, activity: string | null): Ticket {
    db.transaction(() => {
      const waiting = db
        .query(`SELECT id, blocked_by FROM tickets WHERE blocked_by LIKE ?`)
        .all(`%"${ticket.ref}"%`) as { id: number; blocked_by: string }[];
      for (const w of waiting) {
        const rest = (JSON.parse(w.blocked_by) as string[]).filter((r) => r !== ticket.ref);
        db.query("UPDATE tickets SET blocked_by = ? WHERE id = ?").run(JSON.stringify(rest), w.id);
      }
      const row = requireRow(ticket.ref);
      db.query("DELETE FROM ticket_events WHERE ticket_id = ?").run(row.id);
      db.query("DELETE FROM ticket_sections WHERE ticket_id = ?").run(row.id);
      db.query("DELETE FROM ticket_attachments WHERE ticket_id = ?").run(row.id);
      db.query("DELETE FROM ticket_runs WHERE ticket_id = ?").run(row.id);
      db.query("DELETE FROM tickets WHERE id = ?").run(row.id);
      const project = projectRow(ticket.project);
      touchProject(project.id, now().toISOString());
      if (activity) recordActivity({ project: ticket.project, text: activity });
    })();
    return ticket;
  }

  /** Check the Sprint Board fields present in `input`; null (or "") clears one. */
  function fieldColumns(input: TicketPatch): FieldColumns {
    const out: FieldColumns = {};
    if (input.sprint !== undefined) out.sprint_id = cleared(input.sprint) ? null : openSprintRow(db, input.sprint).id;
    if (input.uatRelease !== undefined) out.uat_release = normalizeRelease("uat", input.uatRelease, releaseField("uat"));
    if (input.prodRelease !== undefined) out.prod_release = normalizeRelease("prod", input.prodRelease, releaseField("prod"));
    if (input.severity !== undefined) out.severity = cleared(input.severity) ? null : oneOf(input.severity, SEVERITIES, "severity");
    if (input.type !== undefined) out.type = cleared(input.type) ? null : oneOf(input.type, TICKET_TYPES, "type");
    return out;
  }

  /**
   * The owner moves many Tickets to one รอบ UAT (null = out of any): one Activity line per ระบบ.
   * Statuses stay as they are.
   */
  function moveToUatRelease(body: { refs?: unknown; to?: unknown }): Ticket[] {
    const { refs } = body;
    if (!Array.isArray(refs) || refs.length === 0 || refs.some((r) => typeof r !== "string")) {
      throw new BoardError("invalid", "refs ต้องเป็นรายการ ref ของ Ticket อย่างน้อย 1 ใบ");
    }
    if (!("to" in body)) throw new BoardError("invalid", "ระบุ to: รอบ UAT ปลายทาง (uat-YYYY.MM.DD-N) หรือ null");
    const to = normalizeRelease("uat", body.to, "to");
    const rows = [...new Set((refs as string[]).map((r) => r.trim().toUpperCase()))].map(requireRow);
    const stamp = now().toISOString();
    db.transaction(() => {
      for (const row of rows) {
        db.query("UPDATE tickets SET uat_release = ?, updated_at = ? WHERE id = ?").run(to, stamp, row.id);
      }
      for (const code of new Set(rows.map((r) => r.project_code))) {
        const moved = rows.filter((r) => r.project_code === code).map((r) => r.ref);
        touchProject(projectRow(code).id, stamp);
        recordActivity({ project: code, text: to ? `ย้าย ${moved.join(", ")} ไปรอบ UAT ${to}` : `ถอดรอบ UAT ของ ${moved.join(", ")}` });
      }
    })();
    return rows.map((r) => getTicket(r.ref));
  }

  /**
   * Closing a Sprint: every Ticket in it that is not done goes to `to` (null = out of any
   * Sprint). Done ones stay. Activity is the Sprint's; returns the refs that moved.
   */
  function moveUnfinishedOutOfSprint(sprintId: number, to: number | null): string[] {
    const rows = db
      .query("SELECT id, ref FROM tickets WHERE sprint_id = ? AND status <> 'done' ORDER BY id")
      .all(sprintId) as { id: number; ref: string }[];
    const stamp = now().toISOString();
    for (const r of rows) db.query("UPDATE tickets SET sprint_id = ?, updated_at = ? WHERE id = ?").run(to, stamp, r.id);
    return rows.map((r) => r.ref);
  }

  function normalizeBlockedBy(value: unknown, selfRef: string): string[] {
    if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) {
      throw new BoardError("invalid", "blockedBy ต้องเป็นรายการ ref ของ Ticket");
    }
    const refs = [...new Set((value as string[]).map((v) => v.trim().toUpperCase()).filter(Boolean))];
    for (const ref of refs) {
      if (ref === selfRef) throw new BoardError("invalid", "Ticket บล็อกตัวเองไม่ได้");
      if (!findRow(ref)) throw new BoardError("invalid", `blockedBy: ไม่พบ Ticket ${ref}`);
    }
    return refs;
  }

  return {
    listTickets,
    listAll,
    listByStatus,
    getTicket,
    createTicket,
    updateTicket,
    recordWork,
    recordCi,
    appendSection,
    setQuotaStop,
    setAgent,
    agentOf,
    deleteDraft,
    deleteTicket,
    summarize,
    moveToUatRelease,
    moveUnfinishedOutOfSprint,
  };
}

/**
 * One Activity line per Sprint Board field that differs between `before` and `after`
 * (Sprint, รอบ UAT, รอบ Prod, Severity, Type, Assignee), e.g. `DEVBOARD-5 → Sprint 5`.
 */
export function fieldChanges(before: Ticket, after: Ticket): string[] {
  const ref = after.ref;
  const lines: string[] = [];
  if (before.sprint?.id !== after.sprint?.id) lines.push(after.sprint ? `${ref} → ${after.sprint.name}` : `${ref} ออกจาก ${before.sprint!.name}`);
  if (before.uatRelease !== after.uatRelease) lines.push(after.uatRelease ? `${ref} → รอบ UAT ${after.uatRelease}` : `${ref} ถอดรอบ UAT`);
  if (before.prodRelease !== after.prodRelease) lines.push(after.prodRelease ? `${ref} → รอบ Prod ${after.prodRelease}` : `${ref} ถอดรอบ Prod`);
  if (before.severity !== after.severity) lines.push(after.severity ? `${ref} Severity → ${after.severity}` : `${ref} ล้าง Severity`);
  if (before.type !== after.type) lines.push(after.type ? `${ref} Type → ${after.type}` : `${ref} ล้าง Type`);
  if (before.by !== after.by) lines.push(after.by ? `${ref} Assignee → ${clip(after.by, 80)}` : `${ref} ล้าง Assignee`);
  return lines;
}

/** A Sprint Board field is cleared by null or "" (an emptied input on the page sends ""). */
function cleared(value: unknown): boolean {
  return value === null || value === "";
}

/** A release label of `kind` (trimmed), or null to clear it. */
function normalizeRelease(kind: ReleaseKind, value: unknown, field: string): string | null {
  if (cleared(value)) return null;
  const label = typeof value === "string" ? value.trim() : "";
  if (!parseRelease(kind, label)) {
    const prefix = RELEASE_PREFIX[kind];
    throw new BoardError("invalid", `${field} ต้องเป็น ${prefix}YYYY.MM.DD-N (วันที่จริง, N ตั้งแต่ 1) เช่น ${prefix}2026.12.20-1`);
  }
  return label;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (!allowed.includes(value as T)) throw new BoardError("invalid", `${field} ต้องเป็นหนึ่งใน: ${allowed.join(", ")} หรือ null`);
  return value as T;
}

/** Which non-status fields of a Ticket changed, in words; "" if none did. The Sprint Board fields have their own lines. */
function describeTicketEdit(before: TicketRow, columns: Record<string, string | number | null>): string {
  const labels: [keyof TicketRow, string][] = [
    ["title", "ชื่อ"],
    ["detail", "รายละเอียด"],
    ["priority", "priority"],
    ["blocked_by", "Blocked by"],
  ];
  const parts = labels.filter(([col]) => columns[col] !== undefined && columns[col] !== before[col]).map(([, l]) => l);
  if (typeof columns.ac === "string" && columns.ac !== before.ac) {
    const ac: AcItem[] = JSON.parse(columns.ac);
    parts.push(`AC ${ac.filter((a) => a.done).length}/${ac.length}`);
  }
  return parts.join(", ");
}

function normalizeAc(value: unknown): AcItem[] {
  if (!Array.isArray(value)) throw new BoardError("invalid", "ac ต้องเป็นรายการ");
  return value.map((item): AcItem => {
    if (typeof item === "string") return { text: requireText(item, "ac[].text"), done: false };
    if (typeof item === "object" && item !== null) {
      const { text, done } = item as { text?: unknown; done?: unknown };
      if (done !== undefined && typeof done !== "boolean") throw new BoardError("invalid", "ac[].done ต้องเป็น true/false");
      return { text: requireText(text, "ac[].text"), done: done === true };
    }
    throw new BoardError("invalid", "ac ต้องเป็นข้อความ หรือ { text, done }");
  });
}

function normalizePriority(value: unknown): Priority {
  if (!PRIORITIES.includes(value as Priority)) {
    throw new BoardError("invalid", `priority ต้องเป็นหนึ่งใน: ${PRIORITIES.join(", ")}`);
  }
  return value as Priority;
}

function normalizeStatus(value: unknown): TicketStatus {
  if (!TICKET_STATUSES.includes(value as TicketStatus)) {
    throw new BoardError("invalid", `status ต้องเป็นหนึ่งใน: ${TICKET_STATUSES.join(", ")}`);
  }
  return value as TicketStatus;
}
