import type { Note } from "./note-domain.ts";
import type { Notes } from "./notes.ts";

/**
 * Export of คลังโน้ต: one markdown file per note, archived ones included, in a
 * folder per kind under `notes/`, packed as tar.gz with Bun's built-in
 * `Bun.Archive` (no dependency). A copy to read with other tools — there is
 * no import (ADR-0005).
 */

/** Longest slug in characters, so names stay well under file-system limits. */
const SLUG_MAX = 80;

/**
 * A file name that is safe on every OS and never collides: the note id, then
 * the title with path separators, dots, reserved and control characters
 * turned into `-`. Thai and other letters are kept.
 */
export function noteFileName(note: Pick<Note, "id" | "title">): string {
  const slug = [...note.title.normalize("NFC").replace(/[\s./\\<>:"|?*\x00-\x1f\x7f]+/g, "-").replace(/^-+|-+$/g, "")]
    .slice(0, SLUG_MAX)
    .join("")
    .replace(/-+$/, "");
  return slug ? `${note.id}-${slug}.md` : `${note.id}.md`;
}

/**
 * Markdown with YAML front matter. Every value is written as JSON, which is
 * valid YAML, so quotes, colons and line breaks in a title stay intact.
 */
export function noteMarkdown(note: Note): string {
  const meta: Record<string, unknown> = {
    id: note.id,
    title: note.title,
    kind: note.kind,
    project: note.project,
    ticket: note.ticket,
    tags: note.tags,
    visibility: note.visibility,
    author: note.author,
    pinned: note.pinned,
    reviewed: note.reviewedAt,
    archived: note.archivedAt,
    source: note.source,
    created: note.createdAt,
    updated: note.updatedAt,
  };
  const front = Object.entries(meta)
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    .join("\n");
  const body = note.body.trim() ? `\n\n${note.body.replace(/\s+$/, "")}` : "";
  return `---\n${front}\n---\n# ${note.title}${body}\n`;
}

/** Every note the owner has, as a tar.gz named after today's local date. */
export async function exportNotes(notes: Notes, now: Date = new Date()): Promise<{ fileName: string; body: Blob }> {
  const files: Record<string, string> = {};
  for (const note of notes.list({ archived: true }, "owner")) {
    files[`notes/${note.kind}/${noteFileName(note)}`] = noteMarkdown(note);
  }
  const body = await new Bun.Archive(files, { compress: "gzip" }).blob();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  return { fileName: `notes-${day}.tar.gz`, body };
}
