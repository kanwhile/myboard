import type { Phase, TicketStatus } from "../src/core/domain.ts";
import type { Tone } from "./kit.ts";

/** Small helpers shared by every view of the page: escaping, display formats, the API call. */

export function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function phaseTone(phase: Phase): Tone {
  if (phase === "Deployed / Live") return "success";
  if (phase === "In Development" || phase === "Testing / UAT") return "brand";
  return "neutral";
}

export const THAI_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

/** `2027-01-20` → `20 ม.ค. 27`. */
export function shortDate(iso: string | null) {
  if (!iso) return "-";
  const [y, m, d] = iso.split("-");
  return `${Number(d)} ${THAI_MONTHS[Number(m) - 1]} ${y!.slice(2)}`;
}

export function codeTag(code: string) {
  return `<wa-tag size="s" class="code-tag">${esc(code)}</wa-tag>`;
}

export function projectHref(code: string) {
  return `#/p/${encodeURIComponent(code)}`;
}

/** The ระบบ code of a Ticket ref (`PAY-GW-3` → `PAY-GW`); a code may itself contain "-". */
export function refProject(ref: string) {
  return ref.replace(/-\d+$/, "");
}

/** A Ticket's own page, under its ระบบ. */
export function ticketHref(code: string, ref: string) {
  return `${projectHref(code)}/${encodeURIComponent(ref)}`;
}

/* ===== Ticket status (shared by the ระบบ page's Kanban and the Ticket drawer) ===== */

export const STATUS_LABEL: Record<TicketStatus, string> = {
  draft: "Draft",
  queued: "ต้องทำ",
  "in-progress": "กำลังทำ",
  "in-review": "รอรีวิว PR",
  "on-staging": "ทดสอบบน staging",
  unclear: "รอคุณตัดสิน",
  done: "เสร็จ",
};

/* ===== API: the page only talks to the REST adapter ===== */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Call the board's REST API. A body is sent as JSON, a `file` as is with its
 * own type (POST unless `method` says otherwise).
 */
export async function api<T>(path: string, init: { method?: string; body?: unknown; file?: Blob } = {}): Promise<T> {
  const sends = init.body !== undefined || init.file !== undefined;
  const res = await fetch(path, {
    method: init.method ?? (sends ? "POST" : "GET"),
    headers: init.file ? { "content-type": init.file.type } : init.body === undefined ? undefined : { "content-type": "application/json" },
    body: init.file ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data?.error?.message ?? `HTTP ${res.status}`);
  return data as T;
}

/** What to tell the owner about something a `catch` caught. */
export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** GET a file the board serves as text (an attached .md / .html). */
export async function apiText(path: string): Promise<string> {
  const res = await fetch(path);
  if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`);
  return res.text();
}

/**
 * Loads overlap (every pushed change refetches), so an older response can
 * arrive after a newer one. Call the returned `begin()` when a load starts; the
 * check it returns says whether that load is still the newest when it lands.
 */
export function latestOnly(): () => () => boolean {
  let newest = 0;
  return () => {
    const mine = ++newest;
    return () => mine === newest;
  };
}

/** "5 นาทีที่แล้ว" for a moment in the past. */
export function ago(iso: string) {
  const d = Date.now() - Date.parse(iso);
  if (d < 60_000) return "เมื่อกี้";
  if (d < 3_600_000) return `${Math.floor(d / 60_000)} นาทีที่แล้ว`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)} ชม.ที่แล้ว`;
  return `${Math.floor(d / 86_400_000)} วันที่แล้ว`;
}

let snippetId = 0;

/** A block of text to copy (a command, a config), with its copy button. */
export function snippet(code: string) {
  const id = `snip-${++snippetId}`;
  return `<div class="snip"><wa-copy-button class="copy" from="${id}" copy-label="คัดลอก" success-label="คัดลอกแล้ว"></wa-copy-button><pre><code id="${id}">${esc(code)}</code></pre></div>`;
}
