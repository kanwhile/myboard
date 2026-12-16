import type { Database } from "bun:sqlite";
import { BoardError, clip, type ActivityRecorder } from "./board.ts";
import {
  ATTACHMENT_TYPES,
  MAX_ATTACHMENT_BYTES,
  type Actor,
  type AttachmentType,
  type TicketAttachment,
} from "./domain.ts";

/**
 * Board Core — images attached to a Ticket (ticket 16). The type is read from
 * the bytes, never from what the sender claims, so only raster images the
 * page can show inline are ever stored or served.
 */

/** An image as it arrives: raw bytes and the name the sender gave it (may be empty). */
export type AttachmentFile = { bytes: Uint8Array; filename?: unknown };

type AttachmentRow = {
  id: number;
  ticket_id: number;
  filename: string;
  mime: AttachmentType;
  size: number;
  author: Actor;
  at: string;
};

const SELECT_META = "SELECT id, ticket_id, filename, mime, size, author, at FROM ticket_attachments";
const MAX_FILENAME = 200;
const EXTENSION: Record<AttachmentType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

/** Why an image over MAX_ATTACHMENT_BYTES is refused. */
export const TOO_LARGE = `รูปใหญ่ได้ไม่เกิน ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB`;

export function attachmentUrl(id: number) {
  return `/api/attachments/${id}`;
}

function toAttachment(row: AttachmentRow): TicketAttachment {
  return { id: row.id, filename: row.filename, mime: row.mime, size: row.size, by: row.author, at: row.at, url: attachmentUrl(row.id) };
}

/** A Ticket's attachments, oldest first (for `toTicket`). */
export function attachmentsOf(db: Database, ticketId: number): TicketAttachment[] {
  return (db.query(`${SELECT_META} WHERE ticket_id = ? ORDER BY id`).all(ticketId) as AttachmentRow[]).map(toAttachment);
}

export function createAttachmentRules(db: Database, now: () => Date, recordActivity: ActivityRecorder) {
  function ticketRow(ref: string): { id: number; ref: string; project_id: number; project_code: string } {
    const row = db
      .query("SELECT t.id, t.ref, t.project_id, p.code AS project_code FROM tickets t JOIN projects p ON p.id = t.project_id WHERE t.ref = ?")
      .get(ref.trim().toUpperCase()) as { id: number; ref: string; project_id: number; project_code: string } | null;
    if (!row) throw new BoardError("not-found", `ไม่พบ Ticket ${ref}`);
    return row;
  }

  type FullRow = AttachmentRow & { ref: string; project_id: number; project_code: string };

  function requireRow(id: unknown): FullRow {
    const n = typeof id === "number" ? id : Number(id);
    const row = Number.isInteger(n) && n > 0
      ? (db
          .query(
            `SELECT a.id, a.ticket_id, a.filename, a.mime, a.size, a.author, a.at, t.ref, t.project_id, p.code AS project_code
             FROM ticket_attachments a JOIN tickets t ON t.id = a.ticket_id JOIN projects p ON p.id = t.project_id
             WHERE a.id = ?`,
          )
          .get(n) as FullRow | null)
      : null;
    if (!row) throw new BoardError("not-found", `ไม่พบรูปแนบ #${String(id)}`);
    return row;
  }

  function touch(ticketId: number, projectId: number, stamp: string) {
    db.query("UPDATE tickets SET updated_at = ? WHERE id = ?").run(stamp, ticketId);
    db.query("UPDATE projects SET updated_at = ? WHERE id = ?").run(stamp, projectId);
  }

  /**
   * Attach an image. The owner's attachments are logged here; an Agent's are
   * logged by the tracker as that Agent. Returns the attachment and the Ticket's ref.
   */
  function add(ref: string, file: AttachmentFile, actor: Actor = "owner"): { attachment: TicketAttachment; ref: string } {
    const ticket = ticketRow(ref);
    const mime = sniffImage(file.bytes);
    const filename = cleanFilename(file.filename, mime);
    const stamp = now().toISOString();
    const id = db.transaction(() => {
      const { lastInsertRowid } = db
        .query("INSERT INTO ticket_attachments (ticket_id, filename, mime, size, data, author, at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(ticket.id, filename, mime, file.bytes.length, file.bytes, actor, stamp);
      touch(ticket.id, ticket.project_id, stamp);
      if (actor === "owner") recordActivity({ project: ticket.project_code, text: `แนบรูป "${clip(filename, 80)}" กับ ${ticket.ref}` });
      return Number(lastInsertRowid);
    })();
    return { attachment: get(id), ref: ticket.ref };
  }

  function get(id: unknown): TicketAttachment {
    return toAttachment(requireRow(id));
  }

  /** The attachment, the Ticket it belongs to, and its bytes. */
  function read(id: unknown): { attachment: TicketAttachment; ref: string; bytes: Uint8Array<ArrayBuffer> } {
    const row = requireRow(id);
    const { data } = db.query("SELECT data FROM ticket_attachments WHERE id = ?").get(row.id) as { data: Uint8Array };
    return { attachment: toAttachment(row), ref: row.ref, bytes: new Uint8Array(data) };
  }

  /** Like `read`, but only an attachment of Ticket `ref`; another Ticket's counts as not found. */
  function readOf(ref: string, id: unknown) {
    const ticket = ticketRow(ref);
    const row = (() => {
      try {
        return requireRow(id);
      } catch {
        return null;
      }
    })();
    if (!row || row.ticket_id !== ticket.id) throw new BoardError("not-found", `${ticket.ref} ไม่มีรูปแนบ #${String(id)}`);
    return read(row.id);
  }

  /** The owner removes an attachment for good. Returns the Ticket's ref. */
  function remove(id: unknown): { attachment: TicketAttachment; ref: string } {
    const row = requireRow(id);
    const stamp = now().toISOString();
    db.transaction(() => {
      db.query("DELETE FROM ticket_attachments WHERE id = ?").run(row.id);
      touch(row.ticket_id, row.project_id, stamp);
      recordActivity({ project: row.project_code, text: `ลบรูป "${clip(row.filename, 80)}" จาก ${row.ref}` });
    })();
    return { attachment: toAttachment(row), ref: row.ref };
  }

  return { add, get, read, readOf, remove };
}

/** The image type from the file's magic bytes; anything else is refused. */
export function sniffImage(bytes: Uint8Array): AttachmentType {
  if (bytes.length === 0) throw new BoardError("invalid", "ไฟล์ว่าง");
  if (bytes.length > MAX_ATTACHMENT_BYTES) {
    throw new BoardError("invalid", TOO_LARGE);
  }
  const starts = (sig: number[], at = 0) => sig.every((b, i) => bytes[at + i] === b);
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts(ascii("GIF87a")) || starts(ascii("GIF89a"))) return "image/gif";
  if (starts(ascii("RIFF")) && starts(ascii("WEBP"), 8)) return "image/webp";
  throw new BoardError("invalid", `รับเฉพาะรูป ${ATTACHMENT_TYPES.map((t) => EXTENSION[t].toUpperCase()).join(" / ")}`);
}

/** A display name without paths or control characters; a missing one becomes `image.<ext>`. */
function cleanFilename(value: unknown, mime: AttachmentType): string {
  if (value !== undefined && value !== null && typeof value !== "string") {
    throw new BoardError("invalid", "filename ต้องเป็นข้อความ");
  }
  const base = (value ?? "").split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return base ? base.slice(0, MAX_FILENAME) : `image.${EXTENSION[mime]}`;
}
