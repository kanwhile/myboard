import type { Health, Phase } from "../src/core/domain.ts";
import type { Tone } from "./kit.ts";

/** Small display helpers shared by the Command Center views and the ระบบ page. */

export function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function healthTone(h: Health): Tone {
  return h === "On Track" ? "success" : h === "At Risk" ? "warning" : "danger";
}

export function phaseTone(phase: Phase): Tone {
  if (phase === "Deployed / Live") return "success";
  if (phase === "In Development" || phase === "Testing / UAT") return "brand";
  return "neutral";
}

export function updatedLabel(days: number) {
  return days === 0 ? "อัปเดตวันนี้" : `อัปเดต ${days} วันที่แล้ว`;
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
