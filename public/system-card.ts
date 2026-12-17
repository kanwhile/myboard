import type { Health, Project } from "../src/core/domain.ts";
import { workingAgents } from "./agents.ts";
import { esc, projectHref, shortDate } from "./format.ts";
import { inboxSummary } from "./inbox.ts";
import { meaningPill, pill, type Meaning } from "./kit.ts";

/**
 * The ระบบ card (spec story 9, DESIGN.md colours): เฟส, สุขภาพงาน, a progress
 * ring coloured by สุขภาพงาน, code, name, Next Focus in serif (or the Blocker
 * in coral), and a foot with Agents, Tickets and the กำหนดส่ง.
 *
 * Used by the ระบบ menu (systems.ts) and the วันนี้ page. The card is a link to
 * the ระบบ page, so it needs no click handler wherever it is placed.
 */

/** What a สุขภาพงาน means, for pills and anything coloured by it. */
export const HEALTH_MEANING: Record<Health, Meaning> = {
  "On Track": "onTrack",
  "At Risk": "atRisk",
  Blocked: "blocked",
};

/**
 * The accent hue of a สุขภาพงาน (mint / sun / coral). CSS classes
 * `.hue-mint`, `.hue-sun`, `.hue-coral` in app.css set `--hue`, `--hue-soft`
 * and `--hue-ink` from it.
 */
export function healthHue(h: Health): "mint" | "sun" | "coral" {
  return h === "On Track" ? "mint" : h === "At Risk" ? "sun" : "coral";
}

/** A สุขภาพงาน pill coloured by meaning. */
export function healthPill(h: Health): string {
  return meaningPill(HEALTH_MEANING[h], h, { dot: true });
}

/** A เฟส pill: quiet, so สุขภาพงาน carries the colour. */
export function phasePill(p: Project): string {
  return pill("neutral", p.phase);
}

/** The progress ring: done ÷ total Tickets, coloured by สุขภาพงาน; a check at 100%. */
export function progressRing(p: Project, size: "m" | "s" = "m"): string {
  const value = p.tickets.progress;
  const label = `ความคืบหน้า ${p.name} ${value}%`;
  const inner = value >= 100 ? '<wa-icon name="check"></wa-icon>' : String(value);
  return `<wa-progress-ring class="sys-ring hue-${healthHue(p.health)}${size === "s" ? " is-s" : ""}" value="${value}" label="${esc(label)}">${inner}</wa-progress-ring>`;
}

/** The line under the name: the Blocker (coral) when there is one, else Next Focus. Stale adds "นิ่ง n วัน". */
export function focusLine(p: Project): string {
  const stale = p.stale ? ` · นิ่ง ${p.daysSinceUpdate} วัน` : "";
  if (p.blocker) return `<p class="sys-next is-blocker">ติด: ${esc(p.blocker)}${stale}</p>`;
  if (p.nextFocus) return `<p class="sys-next">ต่อไป: ${esc(p.nextFocus)}${stale}</p>`;
  return `<p class="sys-next is-empty">ยังไม่ได้ตั้ง Next Focus${stale}</p>`;
}

/** กำหนดส่ง as the card and table say it. */
export function dueLabel(p: Project): string {
  if (p.phase === "Deployed / Live" && p.tickets.progress >= 100) return "ส่งแล้ว";
  return p.targetDate ? `ส่ง ${shortDate(p.targetDate)}` : "ไม่มีกำหนดส่ง";
}

/** The ระบบ card. */
export function systemCard(p: Project): string {
  const t = p.tickets;
  const agents = workingAgents(p.code);
  const todos = inboxSummary().byProject[p.code]?.open ?? 0;
  const foot = [
    agents ? `<span>${agents} Agent ทำงาน</span>` : "",
    todos ? `<span class="sys-waiting">รอคุณ ${todos}</span>` : "",
    `<span>${t.total ? `${t.done}/${t.total} Ticket` : "ยังไม่มี Ticket"}</span>`,
  ].filter(Boolean);
  return `
    <a class="sys-card" href="${projectHref(p.code)}" data-code="${esc(p.code)}" aria-label="${esc(`${p.code} ${p.name} — ${p.phase}, ${p.health}, ${t.progress}%`)}">
      <div class="sys-top">${phasePill(p)}${healthPill(p.health)}<span class="spacer"></span>${progressRing(p)}</div>
      <div><div class="sys-code">${esc(p.code)}</div><h3 class="sys-name">${esc(p.name)}</h3></div>
      ${focusLine(p)}
      <div class="sys-foot">${foot.join('<span aria-hidden="true">·</span>')}<span class="spacer"></span><span>${dueLabel(p)}</span></div>
    </a>`;
}
