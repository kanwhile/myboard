import type { Database } from "bun:sqlite";
import { BoardError, clip, type ActivityRecorder } from "./board.ts";
import {
  MAX_ATTACHMENT_BYTES,
  isImageType,
  type Actor,
  type AttachmentType,
  type TicketAttachment,
} from "./domain.ts";

/**
 * Board Core — files attached to a Ticket: images (ticket 16), and .md /
 * .html (ticket 17). An image's type is read from its bytes, never from what
 * the sender claims. A text file's type comes from its extension (or, with
 * none, the declared type) and its content must be UTF-8 text. HTML is kept
 * as data only: the adapters must never serve it as a page.
 */

/**
 * A file as it arrives: raw bytes, the name the sender gave it (may be empty)
 * and the content-type it declared (used only for a text file without a known extension).
 */
export type AttachmentFile = { bytes: Uint8Array; filename?: unknown; declaredType?: string };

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
  "text/markdown": "md",
  "text/html": "html",
};
const TEXT_EXTENSIONS: Record<string, AttachmentType> = {
  md: "text/markdown",
  markdown: "text/markdown",
  html: "text/html",
  htm: "text/html",
};
const ACCEPTED = "รูป PNG / JPEG / GIF / WebP หรือไฟล์ .md / .html";

/** Why a file over MAX_ATTACHMENT_BYTES is refused. */
export const TOO_LARGE = `ไฟล์ใหญ่ได้ไม่เกิน ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB`;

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
    if (!row) throw new BoardError("not-found", `ไม่พบไฟล์แนบ #${String(id)}`);
    return row;
  }

  function touch(ticketId: number, projectId: number, stamp: string) {
    db.query("UPDATE tickets SET updated_at = ? WHERE id = ?").run(stamp, ticketId);
    db.query("UPDATE projects SET updated_at = ? WHERE id = ?").run(stamp, projectId);
  }

  /**
   * Attach a file. The owner's attachments are logged here; an Agent's are
   * logged by the tracker as that Agent. Returns the attachment and the Ticket's ref.
   */
  function add(ref: string, file: AttachmentFile, actor: Actor = "owner"): { attachment: TicketAttachment; ref: string } {
    const ticket = ticketRow(ref);
    const name = cleanName(file.filename);
    const mime = detectType(file.bytes, name, file.declaredType);
    const filename = name || `${isImageType(mime) ? "image" : "file"}.${EXTENSION[mime]}`;
    const stamp = now().toISOString();
    const id = db.transaction(() => {
      const { lastInsertRowid } = db
        .query("INSERT INTO ticket_attachments (ticket_id, filename, mime, size, data, author, at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(ticket.id, filename, mime, file.bytes.length, file.bytes, actor, stamp);
      touch(ticket.id, ticket.project_id, stamp);
      if (actor === "owner") recordActivity({ project: ticket.project_code, text: `แนบ${attachmentNoun(mime)} "${clip(filename, 80)}" กับ ${ticket.ref}` });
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
    if (!row || row.ticket_id !== ticket.id) throw new BoardError("not-found", `${ticket.ref} ไม่มีไฟล์แนบ #${String(id)}`);
    return read(row.id);
  }

  /** The owner removes an attachment for good. Returns the Ticket's ref. */
  function remove(id: unknown): { attachment: TicketAttachment; ref: string } {
    const row = requireRow(id);
    const stamp = now().toISOString();
    db.transaction(() => {
      db.query("DELETE FROM ticket_attachments WHERE id = ?").run(row.id);
      touch(row.ticket_id, row.project_id, stamp);
      recordActivity({ project: row.project_code, text: `ลบ${attachmentNoun(row.mime)} "${clip(row.filename, 80)}" จาก ${row.ref}` });
    })();
    return { attachment: toAttachment(row), ref: row.ref };
  }

  return { add, get, read, readOf, remove };
}

/** "รูป" for an image, "ไฟล์" for anything else (Activity lines). */
export function attachmentNoun(mime: string): string {
  return isImageType(mime) ? "รูป" : "ไฟล์";
}

/** What the file is: an image by its bytes, else .md / .html by extension (or declared type) with UTF-8 content. */
function detectType(bytes: Uint8Array, name: string, declared = ""): AttachmentType {
  if (bytes.length === 0) throw new BoardError("invalid", "ไฟล์ว่าง");
  if (bytes.length > MAX_ATTACHMENT_BYTES) throw new BoardError("invalid", TOO_LARGE);
  const image = sniffImage(bytes);
  if (image) return image;
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  const declaredText = /^text\/(markdown|html)\b/i.exec(declared)?.[1]?.toLowerCase();
  const mime = ext ? TEXT_EXTENSIONS[ext] : declaredText ? (`text/${declaredText}` as AttachmentType) : undefined;
  if (!mime) throw new BoardError("invalid", `รับเฉพาะ${ACCEPTED}`);
  if (!isUtf8Text(bytes)) throw new BoardError("invalid", `${name || "ไฟล์"} ไม่ใช่ข้อความ UTF-8`);
  return mime;
}

/** The image type from the file's magic bytes, or null. */
function sniffImage(bytes: Uint8Array): AttachmentType | null {
  const starts = (sig: number[], at = 0) => sig.every((b, i) => bytes[at + i] === b);
  const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts(ascii("GIF87a")) || starts(ascii("GIF89a"))) return "image/gif";
  if (starts(ascii("RIFF")) && starts(ascii("WEBP"), 8)) return "image/webp";
  return null;
}

function isUtf8Text(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** A display name without paths or control characters ("" when none was given). */
function cleanName(value: unknown): string {
  if (value !== undefined && value !== null && typeof value !== "string") {
    throw new BoardError("invalid", "filename ต้องเป็นข้อความ");
  }
  return (value ?? "").split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, MAX_FILENAME);
}
