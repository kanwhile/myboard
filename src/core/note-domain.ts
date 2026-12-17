/**
 * คลังโน้ต (Notes) vocabulary shared by Board Core and the web page (ADR-0005).
 * Keep this file free of runtime dependencies — it is bundled into the browser.
 */

import type { AgentKind } from "./agent-domain.ts";

/** decision การตัดสินใจ · lesson บทเรียน · idea ไอเดีย · reference อ้างอิง · general ทั่วไป */
export const NOTE_KINDS = ["decision", "lesson", "idea", "reference", "general"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

/** `icon` is a name registered in public/kit.ts. */
export const NOTE_KIND_LABELS: Record<NoteKind, { label: string; icon: string }> = {
  decision: { label: "การตัดสินใจ", icon: "scale-balanced" },
  lesson: { label: "บทเรียน", icon: "graduation-cap" },
  idea: { label: "ไอเดีย", icon: "lightbulb" },
  reference: { label: "อ้างอิง", icon: "link" },
  general: { label: "ทั่วไป", icon: "pen" },
};

/** `agents` = Agents can find it · `owner-only` = only the owner's web page. */
export const NOTE_VISIBILITIES = ["agents", "owner-only"] as const;
export type NoteVisibility = (typeof NOTE_VISIBILITIES)[number];

/** A general note may be personal, so it stays away from Agents unless the owner says otherwise. */
export function defaultVisibility(kind: NoteKind): NoteVisibility {
  return kind === "general" ? "owner-only" : "agents";
}

/** Note as returned by the API. */
export type Note = {
  id: number;
  kind: NoteKind;
  title: string;
  /** Markdown. */
  body: string;
  /** Lower-case, without a leading `#`. */
  tags: string[];
  /** ระบบ code, or null for cross-system knowledge. */
  project: string | null;
  /** Ticket ref such as PAY-GW-6, or null. */
  ticket: string | null;
  /** `"owner"` or the id of the Agent that wrote it. */
  author: string;
  /** The Agent that wrote it, or null when the owner did. */
  agent: { id: string; name: string; kind: AgentKind } | null;
  visibility: NoteVisibility;
  pinned: boolean;
  /** When the owner checked it; the owner's own notes are reviewed when written. */
  reviewedAt: string | null;
  /** True while `reviewedAt` is null (ยังไม่ตรวจ). */
  unreviewed: boolean;
  archivedAt: string | null;
  /** Where it was lifted from, e.g. `request:12` / `activity:40`, or null. */
  source: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Notes plus what looked like a secret in them (the board warns, it does not block). */
export type NoteWrite = { note: Note; warnings: string[] };

const SECRET_PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key"],
  [/\bAKIA[0-9A-Z]{16}\b/, "AWS access key"],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/, "GitHub token"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, "Slack token"],
  [/\bsk-[A-Za-z0-9_-]{20,}/, "API key (sk-…)"],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/, "JWT"],
  [/\bBearer\s+[A-Za-z0-9._~+/-]{20,}/i, "Bearer token"],
  [
    /(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|รหัสผ่าน|รหัส)\s*[:=]\s*["']?[^\s"']{6,}/i,
    "รหัสผ่าน / key",
  ],
];

/**
 * What in the text looks like a key, token or password. The board takes no
 * secrets, so the owner (or Agent) is told — the note is still saved.
 */
export function secretWarnings(text: string): string[] {
  return SECRET_PATTERNS.filter(([re]) => re.test(text)).map(
    ([, what]) => `เนื้อหาดูเหมือน ${what} — บอร์ดไม่เก็บความลับ ถ้าเป็นค่าจริงให้ลบออกแล้วเก็บไว้ที่อื่น`,
  );
}
