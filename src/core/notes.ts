import type { Database } from "bun:sqlite";
import { BoardError, clip, type Board } from "./board.ts";
import type { AgentKind } from "./agent-domain.ts";
import type { AgentDesk } from "./agents.ts";
import { optionalText, requireId, requireText } from "./domain.ts";
import { rejectUnknownKeys } from "./inbox.ts";
import {
  NOTE_KINDS,
  NOTE_KIND_LABELS,
  NOTE_VISIBILITIES,
  defaultVisibility,
  secretWarnings,
  type Note,
  type NoteKind,
  type NoteVisibility,
  type NoteWrite,
} from "./note-domain.ts";

/**
 * Board Core — คลังโน้ต (Notes, ADR-0005). Every rule about notes lives here:
 * kinds, the default visibility per kind, who reviewed what, the secret
 * warning, and search. REST and MCP are thin adapters around it.
 */

export type NoteInput = Record<string, unknown>;

type NoteRow = {
  id: number;
  kind: NoteKind;
  title: string;
  body: string;
  tags: string;
  project_code: string | null;
  ticket_ref: string | null;
  author: string;
  agent_name: string | null;
  agent_kind: AgentKind | null;
  visibility: NoteVisibility;
  pinned: number;
  reviewed_at: string | null;
  archived_at: string | null;
  source: string | null;
  created_at: string;
  updated_at: string;
};

const MAX_TITLE = 200;
const MAX_BODY = 20_000;
const MAX_TAGS = 20;
const MAX_TAG = 40;

/** bm25 is negative (lower = better), so a boost multiplies it. */
const PINNED_BOOST = 2;
const ABOUT_BOOST = 1.5;

export type NoteFilter = {
  q?: string | null;
  /** ระบบ whose notes rank higher, without filtering the others out. */
  about?: string | null;
  kind?: string | null;
  project?: string | null;
  tag?: string | null;
  /** `"owner"` or an Agent id. */
  author?: string | null;
  /** Only notes not yet reviewed (ยังไม่ตรวจ). */
  unreviewed?: boolean;
  /** Include archived notes (they are left out by default). */
  archived?: boolean;
};

const CREATE_KEYS = ["kind", "title", "body", "tags", "project", "ticket", "visibility", "pinned"];
/** An Agent picks neither visibility nor pin: its notes are for Agents, and pinning is the owner's call. */
const AGENT_CREATE_KEYS = ["kind", "title", "body", "tags", "project", "ticket"];

/**
 * Who is reading. An Agent never sees an `owner-only` note, nor (through
 * `get`) an archived one: lists leave them out and `get` answers exactly as if
 * they did not exist, the same as `recall`.
 */
export type NoteViewer = "owner" | "agent";

function agentsMayRead(row: Pick<NoteRow, "visibility" | "archived_at">): boolean {
  return row.visibility === "agents" && row.archived_at === null;
}

const RECALL_KEYS = ["query", "project", "kind", "limit"];
const RECALL_LIMIT = 10;
const MAX_RECALL_LIMIT = 50;
const SNIPPET = 200;

/** What `recall` returns per note: enough to decide whether to `get_note` it. */
export type NoteBrief = Pick<Note, "id" | "title" | "kind" | "project" | "unreviewed"> & { snippet: string };

export type Notes = ReturnType<typeof createNotes>;

export function createNotes(db: Database, board: Board, desk: AgentDesk, now: () => Date = () => new Date()) {
  function get(id: unknown, viewer: NoteViewer = "owner"): Note {
    const n = requireId(id);
    const row = db.query(`${SELECT} WHERE n.id = ?`).get(n) as NoteRow | null;
    if (!row || (viewer === "agent" && !agentsMayRead(row))) throw new BoardError("not-found", `ไม่พบโน้ต ${n}`);
    return toNote(row);
  }

  /**
   * `recall`: search the notes an Agent may see. `project` only ranks that
   * ระบบ first, so cross-system knowledge still shows. Results are brief.
   */
  function recall(input: NoteInput): NoteBrief[] {
    rejectUnknownKeys(input, RECALL_KEYS, "recall");
    const query = requireText(input.query, "query", MAX_TITLE);
    const { project } = normalizeLink(input.project, null);
    const kind = input.kind === undefined ? null : oneOf(input.kind, NOTE_KINDS, "kind");
    const limit = input.limit === undefined ? RECALL_LIMIT : input.limit;
    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_RECALL_LIMIT) {
      throw new BoardError("invalid", `limit ต้องเป็นจำนวนเต็ม 1–${MAX_RECALL_LIMIT}`);
    }
    return list({ q: query, about: project, kind }, "agent")
      .slice(0, limit)
      .map((n) => ({ id: n.id, title: n.title, kind: n.kind, project: n.project, snippet: snippet(n.body, query), unreviewed: n.unreviewed }));
  }

  /** `get_project`: the ระบบ's pinned notes an Agent may see. */
  function pinnedForAgents(projectCode: string): Note[] {
    return list({ project: projectCode }, "agent").filter((n) => n.pinned);
  }

  /** The owner writes a note: it counts as reviewed straight away. */
  function addOwnNote(input: NoteInput): NoteWrite {
    rejectUnknownKeys(input, CREATE_KEYS, "โน้ต");
    const fields = normalizeNew(input);
    const visibility = input.visibility === undefined ? defaultVisibility(fields.kind) : oneOf(input.visibility, NOTE_VISIBILITIES, "visibility");
    const pinned = optionalBool(input.pinned, "pinned") ?? false;
    const note = create({ ...fields, author: "owner", visibility, pinned, reviewed: true });
    return { note, warnings: warningsFor(note) };
  }

  /**
   * The owner lifts something already on the board into a note (`source` such
   * as `request:<id>` / `activity:<id>`). Lifting the same thing again returns
   * the note made the first time, so a double click never makes two.
   */
  function lift(input: NoteInput, source: string): NoteWrite & { created: boolean } {
    const existing = db.query("SELECT id FROM notes WHERE source = ? ORDER BY id LIMIT 1").get(source) as { id: number } | null;
    if (existing) {
      const note = get(existing.id);
      return { note, warnings: warningsFor(note), created: false };
    }
    const fields = normalizeNew(input);
    const note = create({ ...fields, author: "owner", visibility: defaultVisibility(fields.kind), pinned: false, reviewed: true, source });
    return { note, warnings: warningsFor(note), created: true };
  }

  /**
   * What has been lifted already, `source` → note id (archived notes too, as
   * lifting again opens them), so the page can offer ดูโน้ต instead of
   * เก็บเป็นโน้ต. A deleted note frees its source.
   */
  function sources(): Record<string, number> {
    const rows = db.query("SELECT source, MIN(id) AS id FROM notes WHERE source IS NOT NULL GROUP BY source").all() as {
      source: string;
      id: number;
    }[];
    return Object.fromEntries(rows.map((r) => [r.source, r.id]));
  }

  /**
   * An Agent remembers something (`remember`). It needs a write token. The note
   * is usable at once — visible to Agents whatever its kind — but stays
   * ยังไม่ตรวจ until the owner reviews it, and lands in Activity.
   */
  function addAgentNote(agentId: string, input: NoteInput): NoteWrite {
    const agent = desk.getAgent(agentId);
    desk.authorize(agent, "write");
    rejectUnknownKeys(input, AGENT_CREATE_KEYS, "โน้ต");
    const fields = normalizeNew(input);
    const note = create({ ...fields, author: agent.id, visibility: "agents", pinned: false, reviewed: false }, (n) => {
      desk.recordAgentLine(agent.id, n.project, `📝 จดโน้ต: ${n.title}`);
      return `📝 ${agent.name} จดโน้ต: ${n.title}`;
    });
    return { note, warnings: warningsFor(note) };
  }

  function normalizeNew(input: NoteInput) {
    const kind = oneOf(input.kind, NOTE_KINDS, "kind");
    const title = requireText(input.title, "title", MAX_TITLE);
    const body = optionalText(input.body, "body", MAX_BODY);
    const tags = normalizeTags(input.tags);
    const { project, ticket } = normalizeLink(input.project, input.ticket);
    return { kind, title, body, tags, project, ticket };
  }

  type NewNote = ReturnType<typeof normalizeNew> & {
    author: string;
    visibility: NoteVisibility;
    pinned: boolean;
    reviewed: boolean;
    source?: string | null;
  };

  /**
   * Store a new note and tell open pages. `announce` runs between the two (to
   * log Activity) and may return a toast for the page.
   */
  function create(n: NewNote, announce?: (note: Note) => string | undefined): Note {
    const note = get(insert(n));
    const toast = announce?.(note);
    board.changes.publish({ type: "note.created", project: note.project, data: note, ...(toast ? { toast } : {}) });
    return note;
  }

  function insert(n: NewNote) {
    const at = now().toISOString();
    const result = db
      .query(
        `INSERT INTO notes (kind, title, body, tags, project_code, ticket_ref, author, visibility, pinned,
                            reviewed_at, source, created_at, updated_at)
         VALUES ($kind, $title, $body, $tags, $project, $ticket, $author, $visibility, $pinned, $reviewedAt, $source, $at, $at)`,
      )
      .run({
        kind: n.kind,
        title: n.title,
        body: n.body,
        tags: JSON.stringify(n.tags),
        project: n.project,
        ticket: n.ticket,
        author: n.author,
        visibility: n.visibility,
        pinned: n.pinned ? 1 : 0,
        reviewedAt: n.reviewed ? at : null,
        source: n.source ?? null,
        at,
      });
    return Number(result.lastInsertRowid);
  }

  /**
   * The owner edits a note: any of its fields, `pinned`, and `archived`
   * (true = เก็บเข้าคลัง, false = take it back). Editing does not mark an
   * Agent's note reviewed — that is `review`.
   */
  function update(id: unknown, input: NoteInput): NoteWrite {
    const before = get(id);
    rejectUnknownKeys(input, [...CREATE_KEYS, "archived"], "การแก้โน้ต");
    const kind = input.kind === undefined ? before.kind : oneOf(input.kind, NOTE_KINDS, "kind");
    const title = input.title === undefined ? before.title : requireText(input.title, "title", MAX_TITLE);
    const body = input.body === undefined ? before.body : optionalText(input.body, "body", MAX_BODY);
    const tags = input.tags === undefined ? before.tags : normalizeTags(input.tags);
    const visibility = input.visibility === undefined ? before.visibility : oneOf(input.visibility, NOTE_VISIBILITIES, "visibility");
    const pinned = optionalBool(input.pinned, "pinned") ?? before.pinned;
    const archived = optionalBool(input.archived, "archived");
    const archivedAt = archived === undefined ? before.archivedAt : archived ? (before.archivedAt ?? now().toISOString()) : null;

    let link = { project: before.project, ticket: before.ticket };
    if (input.ticket !== undefined && !blank(input.ticket)) {
      link = normalizeLink(input.project, input.ticket);
    } else if (input.project !== undefined) {
      // A new ระบบ keeps the Ticket only if the Ticket belongs to it.
      const { project } = normalizeLink(input.project, null);
      const keep = input.ticket === undefined && before.ticket && project && before.project === project;
      link = { project, ticket: keep ? before.ticket : null };
    } else if (input.ticket !== undefined) {
      link = { project: before.project, ticket: null };
    }

    db.query(
      `UPDATE notes SET kind = $kind, title = $title, body = $body, tags = $tags, project_code = $project,
         ticket_ref = $ticket, visibility = $visibility, pinned = $pinned, archived_at = $archivedAt, updated_at = $at
       WHERE id = $id`,
    ).run({
      id: before.id,
      kind,
      title,
      body,
      tags: JSON.stringify(tags),
      project: link.project,
      ticket: link.ticket,
      visibility,
      pinned: pinned ? 1 : 0,
      archivedAt,
      at: now().toISOString(),
    });
    const note = get(before.id);
    board.changes.publish({ type: "note.updated", project: note.project, data: note });
    return { note, warnings: warningsFor(note) };
  }

  /** The owner checked the note (ตรวจแล้ว). Reviewing twice keeps the first time. */
  function review(id: unknown): Note {
    const before = get(id);
    if (!before.unreviewed) return before;
    const at = now().toISOString();
    db.query("UPDATE notes SET reviewed_at = ?, updated_at = ? WHERE id = ?").run(at, at, before.id);
    const note = get(before.id);
    board.changes.publish({ type: "note.updated", project: note.project, data: note });
    return note;
  }

  /**
   * The owner deletes a note for good (the search index follows). Agents have
   * no way to delete. The owner's line in Activity names it by id, plus the
   * title only when Agents could read the note anyway.
   */
  function remove(id: unknown): Note {
    const note = get(id);
    db.query("DELETE FROM notes WHERE id = ?").run(note.id);
    desk.recordActivity({ project: note.project, text: `🗑 ลบ${activityName(note)}` });
    board.changes.publish({ type: "note.deleted", project: note.project, data: { id: note.id } });
    return note;
  }

  /** A Ticket ref fixes the ระบบ; a ระบบ given with it must match. */
  function normalizeLink(projectValue: unknown, ticketValue: unknown): { project: string | null; ticket: string | null } {
    let project: string | null = null;
    if (!blank(projectValue)) {
      const code = requireText(projectValue, "project", 32).toUpperCase();
      try {
        project = board.getProject(code).code;
      } catch {
        throw new BoardError("invalid", `ไม่พบระบบ ${code}`);
      }
    }
    let ticket: string | null = null;
    if (!blank(ticketValue)) {
      const ref = requireText(ticketValue, "ticket", 40).toUpperCase();
      let owner: string;
      try {
        owner = board.getTicket(ref).project;
      } catch {
        throw new BoardError("invalid", `ไม่พบ Ticket ${ref}`);
      }
      if (project && project !== owner) throw new BoardError("invalid", `ticket ${ref} ไม่ใช่ของระบบ ${project}`);
      project = owner;
      ticket = ref;
    }
    return { project, ticket };
  }

  /**
   * Search and filter. Words of three characters or more go through the FTS5
   * trigram index ranked by bm25; shorter ones (trigram can't match them) use
   * LIKE. Every word must match. Pinned notes and notes of the ระบบ in `about`
   * rank higher. With no word of three characters or more there is no bm25:
   * results rank by that pin / ระบบ boost, then the latest first. Archived notes
   * stay out unless asked for.
   */
  function list(filter: NoteFilter = {}, viewer: NoteViewer = "owner"): Note[] {
    const where: string[] = [];
    if (viewer === "agent") where.push("n.visibility = 'agents'");
    const params: Record<string, string | null> = {
      about: filter.about ? filter.about.trim().toUpperCase() : null,
    };
    const words = (filter.q ?? "").trim().split(/\s+/).filter(Boolean);
    const long = words.filter((w) => [...w].length >= 3);
    words
      .filter((w) => [...w].length < 3)
      .forEach((w, i) => {
        where.push(`(n.title LIKE $like${i} ESCAPE '\\' OR n.body LIKE $like${i} ESCAPE '\\' OR n.tags LIKE $like${i} ESCAPE '\\')`);
        params[`like${i}`] = `%${w.replace(/[\\%_]/g, (c) => "\\" + c)}%`;
      });
    if (long.length) {
      // Each word is quoted as an FTS5 string, so operators and quotes in it are plain text.
      params.match = long.map((w) => `"${w.replace(/"/g, '""')}"`).join(" ");
    }
    if (!filter.archived) where.push("n.archived_at IS NULL");
    if (filter.kind) {
      where.push("n.kind = $kind");
      params.kind = oneOf(filter.kind, NOTE_KINDS, "kind");
    }
    if (filter.project) {
      where.push("n.project_code = $project");
      params.project = filter.project.trim().toUpperCase();
    }
    if (filter.tag) {
      where.push("EXISTS (SELECT 1 FROM json_each(n.tags) WHERE value = $tag)");
      params.tag = filter.tag.trim().replace(/^#+/, "").toLowerCase();
    }
    if (filter.author) {
      where.push("n.author = $author");
      params.author = filter.author.trim();
    }
    if (filter.unreviewed) where.push("n.reviewed_at IS NULL");

    const boost = `(CASE WHEN n.pinned = 1 THEN ${PINNED_BOOST} ELSE 1 END) *
                   (CASE WHEN n.project_code = $about THEN ${ABOUT_BOOST} ELSE 1 END)`;
    // With FTS words, MATCH runs once: the hits and their bm25 come in through a join.
    const hits = long.length
      ? "JOIN (SELECT rowid AS id, bm25(notes_fts) AS rank FROM notes_fts WHERE notes_fts MATCH $match) hit ON hit.id = n.id"
      : "";
    const relevance = long.length ? `-hit.rank * ${boost}` : boost;
    const sql = `${SELECT} ${hits} ${where.length ? "WHERE " + where.join(" AND ") : ""}
      ORDER BY ${relevance} DESC, n.updated_at DESC, n.id DESC`;
    return (db.query(sql).all(params) as NoteRow[]).map(toNote);
  }

  return { get, list, recall, pinnedForAgents, addOwnNote, addAgentNote, lift, sources, update, review, remove };
}

/**
 * How an Activity line names a note. Agents read Activity (get_project), so an
 * owner-only note shows by id only.
 */
export function activityName(note: Note): string {
  const kind = NOTE_KIND_LABELS[note.kind].label;
  return note.visibility === "agents" ? `${kind} "${clip(note.title)}" (โน้ต #${note.id})` : `${kind} (โน้ต #${note.id})`;
}

/** A short piece of the body, around the first query word found in it. */
function snippet(body: string, query: string): string {
  const text = body.replace(/\s+/g, " ").trim();
  if (text.length <= SNIPPET) return text;
  const lower = text.toLowerCase();
  const hit = query
    .toLowerCase()
    .split(/\s+/)
    .map((w) => lower.indexOf(w))
    .filter((i) => i >= 0)
    .sort((a, b) => a - b)[0];
  const start = hit === undefined || hit < SNIPPET / 2 ? 0 : hit - 40;
  const room = SNIPPET - 1 - (start > 0 ? 1 : 0);
  const piece = text.slice(start, start + room);
  return (start > 0 ? "…" : "") + piece + (start + room < text.length ? "…" : "");
}

/** Secret-looking content anywhere a person or Agent can type. */
function warningsFor(note: Note): string[] {
  return secretWarnings([note.title, note.body, ...note.tags].join("\n"));
}

const SELECT = `
  SELECT n.*, g.name AS agent_name, g.kind AS agent_kind
  FROM notes n LEFT JOIN agents g ON g.id = n.author`;

function toNote(row: NoteRow): Note {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    tags: JSON.parse(row.tags),
    project: row.project_code,
    ticket: row.ticket_ref,
    author: row.author,
    agent: row.author === "owner" ? null : { id: row.author, name: row.agent_name ?? "Agent", kind: row.agent_kind ?? "custom" },
    visibility: row.visibility,
    pinned: row.pinned === 1,
    reviewedAt: row.reviewed_at,
    unreviewed: row.reviewed_at === null,
    archivedAt: row.archived_at,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/* ===== Validation ===== */

function normalizeTags(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_TAGS) {
    throw new BoardError("invalid", `tags ต้องเป็นรายการข้อความ (ไม่เกิน ${MAX_TAGS})`);
  }
  const tags = value.map((t, i) => requireText(t, `tags[${i}]`, MAX_TAG).replace(/^#+/, "").trim().toLowerCase());
  return [...new Set(tags.filter((t) => t !== ""))];
}

function blank(value: unknown): boolean {
  return value === undefined || value === null || value === "";
}

function optionalBool(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new BoardError("invalid", `${field} ต้องเป็น true / false`);
  return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new BoardError("invalid", `${field} ต้องเป็นหนึ่งใน: ${allowed.join(", ")}`);
  }
  return value as T;
}
