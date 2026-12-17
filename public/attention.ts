import { keepTicket, viewQuery } from "./ticket-route.ts";
import type { Project } from "../src/core/domain.ts";
import { REQUEST_TYPE_LABELS, type InboxRequest, type RequestType } from "../src/core/request-domain.ts";
import { ago, api, errorText, codeTag, esc, phaseTone, projectHref, shortDate } from "./format.ts";
import { hl, pageHead, pill, type Highlight } from "./kit.ts";
import { byHealth, healthHue } from "./meaning.ts";
import { healthPill } from "./system-card.ts";
import { requeueButton } from "./queue.ts";

/**
 * ต้องโฟกัส (redesign ticket 05): a sentence naming the ระบบ that are Blocked
 * and At Risk, a filter, and one wide card per ระบบ with its causes and a
 * Check-in box. Which ระบบ need attention is Board Core's rule (`/api/attention`);
 * this page only draws it.
 */

export type AttentionItem = Project & { reasons: string[]; quotaStopped: string[] };

export type AttentionContext = {
  render(): void;
  toast(message: string, variant?: "success" | "danger"): void;
  attention(): AttentionItem[];
  /** Every ระบบ on the board (to tell "no ระบบ yet" from "nothing to focus on"). */
  projects(): Project[];
  loadError(): string;
  /** Open todos of a ระบบ, Agent-blocking ones included. */
  openTodos(code: string): InboxRequest[];
  /** Re-read ระบบ, Attention and todos after a write (live updates also arrive). */
  reload(): void;
};

type Filter = "all" | "blocked" | "risk" | "stale";

const FILTERS: { id: Filter; label: string; match: (p: AttentionItem) => boolean }[] = [
  { id: "all", label: "ทั้งหมด", match: () => true },
  { id: "blocked", label: "Blocked", match: (p) => p.health === "Blocked" },
  { id: "risk", label: "At Risk", match: (p) => p.health === "At Risk" },
  { id: "stale", label: "นิ่งเกิน 7 วันเท่านั้น", match: (p) => p.stale },
];

let ctx: AttentionContext;
let filter: Filter = "all";
/** Check-in words typed but not saved yet, per ระบบ: they survive a re-render. */
const drafts = new Map<string, string>();

export const attentionViews = [
  { id: "attention", label: "ต้องโฟกัส", render: renderAttention, badge: () => ctx.attention().length },
];

export function initAttention(context: AttentionContext) {
  ctx = context;
  const main = document.getElementById("mainView")!;
  main.addEventListener("click", onClick);
  main.addEventListener("input", onInput);
  main.addEventListener("submit", onSubmit);
}

/* ===== The filter lives in the hash, as the old ระบบ filter did: ?health=Blocked · ?health=At%20Risk · ?stale=1 ===== */

function readHash() {
  // An open Ticket (`ticket=`) is not a filter.
  const params = viewQuery(location.hash);
  if (!params) return;
  const health = params.get("health");
  filter = params.get("stale") === "1" ? "stale" : health === "Blocked" ? "blocked" : health === "At Risk" ? "risk" : "all";
}

function writeHash() {
  const query = { all: "", blocked: "?health=Blocked", risk: "?health=At%20Risk", stale: "?stale=1" }[filter];
  const hash = keepTicket(`#/attention${query}`);
  if (location.hash !== hash) history.replaceState(null, "", hash);
}

/* ===== Page ===== */

function renderAttention(): string {
  readHash();
  writeHash();
  if (ctx.loadError()) {
    return `<div class="panel empty"><h2>โหลดข้อมูลไม่สำเร็จ</h2><p class="muted">${esc(ctx.loadError())}</p></div>`;
  }
  // Same order as the heading: Blocked, then At Risk, then the rest.
  const items = [...ctx.attention()].sort(byHealth);
  const shown = items.filter(FILTERS.find((f) => f.id === filter)!.match);
  if (!ctx.projects().length) {
    return `
      <div class="page focus-page">
        ${pageHead({ eyebrow: "ต้องโฟกัส", title: "ยังไม่มีระบบให้โฟกัส", lede: "เพิ่มระบบแรกเพื่อเริ่มติดตามงาน — ระบบที่ติดขัด เสี่ยง หรือนิ่งไปจะขึ้นที่นี่", size: "m" })}
        <div class="panel empty"><p class="muted">ยังไม่มีระบบบนบอร์ด</p><wa-button variant="brand" data-open-add><wa-icon slot="start" name="plus"></wa-icon>เพิ่มระบบแรก</wa-button></div>
      </div>`;
  }
  return `
    <div class="page focus-page">
      ${heading(items)}
      ${items.length ? filterBar(items) : ""}
      ${
        !items.length
          ? ""
          : shown.length
            ? `<div class="focus-list">${shown.map(card).join("")}</div>`
            : `<div class="panel empty-sm muted">ไม่มีระบบที่ตรงกับตัวกรองนี้</div>`
      }
    </div>`;
}

/** "ระบบลางาน ติดมา 9 วัน และ แจ้งซ่อม เริ่มเสี่ยง" from the live list. */
function heading(items: AttentionItem[]): string {
  if (!items.length) {
    return pageHead({
      eyebrow: "ต้องโฟกัส",
      title: "ทุกระบบเดินหน้าตามแผน",
      lede: "ไม่มีระบบที่ Blocked, At Risk, นิ่งเกิน 7 วัน หรือมี Agent หยุดรอคุณ",
      size: "m",
    });
  }
  const blocked = items.filter((p) => p.health === "Blocked");
  const risk = items.filter((p) => p.health === "At Risk");
  const parts: string[] = [];
  if (blocked.length) {
    const days = blocked.length === 1 ? blocked[0]!.daysSinceUpdate : 0;
    parts.push(`${names(blocked, healthHue("Blocked"))} ${days > 0 ? `ติดมา ${days} วัน` : "ติดอยู่"}`);
  }
  if (risk.length) parts.push(`${names(risk, healthHue("At Risk"))} เริ่มเสี่ยง`);
  if (!parts.length) {
    // All On Track: here because an Agent waits, the ระบบ went quiet, or pick-task hit its quota.
    const waiting = items.filter((p) => ctx.openTodos(p.code).some((t) => t.blocking));
    const stale = items.filter((p) => p.stale && !waiting.includes(p));
    const other = items.filter((p) => !waiting.includes(p) && !stale.includes(p));
    if (waiting.length) parts.push(`Agent หยุดรอคุณที่ ${names(waiting, "coral")}`);
    if (stale.length) parts.push(`${names(stale, "sun")} นิ่งเกิน 7 วัน`);
    if (other.length) parts.push(`${names(other, "sun")} มีงานหยุดเพราะโควตา`);
  }
  return pageHead({
    eyebrow: `ต้องโฟกัส · ${items.length} ระบบ`,
    title: parts.join(" และ "),
    lede: "ระบบที่ Blocked, At Risk, นิ่งตั้งแต่ 7 วัน หรือมี Agent หยุดรอคุณ",
    size: "m",
  });
}

/** Up to two names highlighted, then "และอีก n ระบบ". */
function names(list: AttentionItem[], hue: Highlight): string {
  const head = list.slice(0, 2).map((p) => hl(hue, p.name));
  const more = list.length - head.length;
  return head.join(", ") + (more ? ` และอีก ${more} ระบบ` : "");
}

function filterBar(items: AttentionItem[]): string {
  return `
    <div class="row focus-filters" role="group" aria-label="กรองระบบที่ต้องโฟกัส">
      ${FILTERS.map((f) => {
        const on = f.id === filter;
        const count = f.id === "stale" ? "" : ` ${items.filter(f.match).length}`;
        return `<wa-button size="s" pill ${on ? 'class="ink"' : 'appearance="outlined"'} aria-pressed="${on}" data-focus-filter="${f.id}">${esc(f.label)}${count}</wa-button>`;
      }).join("")}
    </div>`;
}

/* ===== One ระบบ ===== */

function card(p: AttentionItem): string {
  // An On Track ระบบ is here for another reason (a waiting Agent, นิ่ง, quota): no health colour.
  const tone = p.health === "On Track" ? "is-other" : `hue-${healthHue(p.health)}`;
  const draft = drafts.get(p.code) ?? "";
  const unblock = p.health !== "On Track" || p.blocker;
  return `
    <article class="focus-card ${tone}" aria-label="${esc(`${p.code} ${p.name}`)}">
      <div class="focus-main">
        <div class="row">${codeTag(p.code)}${pill(phaseTone(p.phase), p.phase)}${healthPill(p.health)}</div>
        <h3><a class="link-plain" href="${projectHref(p.code)}">${esc(p.name)}</a></h3>
        <ul class="focus-reasons">${reasons(p).join("")}</ul>
        ${p.quotaStopped.length ? `<div class="row">${p.quotaStopped.map((ref) => requeueButton(ref, `ใส่ ${ref} กลับเข้าคิว`)).join("")}</div>` : ""}
      </div>
      <form class="checkin-box" data-focus-checkin="${esc(p.code)}">
        <b>บันทึก Check-in วันนี้</b>
        <wa-textarea size="s" rows="3" resize="auto" name="note" class="sr-label" label="${esc(`Check-in ของ ${p.name}`)}"
          placeholder="อัปเดตสถานะล่าสุด (ไม่ใส่ก็ได้) — เก็บเป็นโน้ตของระบบนี้" value="${esc(draft)}"></wa-textarea>
        <div class="row">
          <wa-button size="s" class="ink" type="submit">บันทึก</wa-button>
          ${unblock ? `<wa-button size="s" appearance="outlined" data-focus-unblock="${esc(p.code)}">ปลดล็อกเป็น On Track</wa-button>` : ""}
        </div>
      </form>
    </article>`;
}

/** The causes, one line each: Blocker, days without an update, todos left, Agents waiting, due date. */
function reasons(p: AttentionItem): string[] {
  const out: string[] = [];
  out.push(
    p.blocker
      ? `<li>สาเหตุ / Blocker: <b>${esc(p.blocker)}</b></li>`
      : `<li class="muted">ยังไม่มีบันทึก Blocker — ควรอัปเดตสถานะล่าสุด</li>`,
  );
  if (p.stale) {
    out.push(`<li>นิ่งมา <b class="coral-text">${p.daysSinceUpdate} วัน</b> (อัปเดตล่าสุด ${shortDate(p.updatedAt.slice(0, 10))})</li>`);
  }
  const todos = ctx.openTodos(p.code);
  for (const t of todos.filter((t) => t.blocking)) {
    const who = t.agent?.name ?? "Agent";
    out.push(
      `<li>${esc(who)} <b class="coral-text">หยุดรอ${esc(REQUEST_TYPE_LABELS[t.type].label)}</b> ${esc(ago(t.createdAt))}: <a href="#/inbox">${esc(t.title)}</a></li>`,
    );
  }
  const waiting = todos.filter((t) => !t.blocking);
  if (waiting.length) {
    const byType = new Map<RequestType, number>();
    for (const t of waiting) byType.set(t.type, (byType.get(t.type) ?? 0) + 1);
    const kinds = [...byType].map(([type, n]) => `${REQUEST_TYPE_LABELS[type].label} ${n}`).join(", ");
    out.push(`<li>มี todo ค้าง <a href="#/inbox">${waiting.length} เรื่อง</a> <span class="muted">(${esc(kinds)})</span></li>`);
  }
  if (p.quotaStopped.length) {
    out.push(`<li>pick-task <b class="coral-text">หยุดเพราะโควตา</b>: ${esc(p.quotaStopped.join(", "))} — ใส่กลับเข้าคิวเมื่อโควตากลับมา</li>`);
  }
  if (p.targetDate) out.push(`<li>กำหนดส่ง ${shortDate(p.targetDate)} · ${dueLabel(p.targetDate)}</li>`);
  return out;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function dueLabel(target: string): string {
  const today = Date.parse(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
  const days = Math.round((Date.parse(target + "T00:00:00Z") - today) / DAY_MS);
  if (days > 0) return `เหลือ ${days} วัน`;
  if (days === 0) return '<b class="coral-text">ครบกำหนดวันนี้</b>';
  return `<b class="coral-text">เลยกำหนด ${-days} วัน</b>`;
}

/* ===== Actions ===== */

function onClick(e: MouseEvent) {
  const target = e.target as HTMLElement;
  const f = target.closest<HTMLElement>("[data-focus-filter]");
  if (f) {
    filter = f.dataset.focusFilter as Filter;
    writeHash();
    return ctx.render();
  }
  const unblock = target.closest<HTMLElement>("[data-focus-unblock]");
  if (unblock) {
    const code = unblock.dataset.focusUnblock!;
    void send(unblock, async () => {
      await api(`/api/projects/${encodeURIComponent(code)}/unblock`, { body: {} });
      return `${code} กลับมาเป็น On Track แล้ว`;
    });
  }
}

function onInput(e: Event) {
  const area = (e.target as HTMLElement).closest<HTMLElement & { value: string }>("wa-textarea[name=note]");
  const code = area?.closest<HTMLElement>("[data-focus-checkin]")?.dataset.focusCheckin;
  if (area && code) drafts.set(code, area.value);
}

function onSubmit(e: Event) {
  const form = (e.target as HTMLElement).closest<HTMLFormElement>("form[data-focus-checkin]");
  if (!form) return;
  e.preventDefault();
  const code = form.dataset.focusCheckin!;
  const words = (form.querySelector<HTMLElement & { value: string }>("wa-textarea[name=note]")?.value ?? "").trim();
  void send(form.querySelector<HTMLElement>("wa-button[type=submit]"), async () => {
    // The Check-in itself takes no words (REST unchanged); the words become a note on the ระบบ.
    if (words) {
      await api("/api/notes", {
        body: { kind: "general", title: `Check-in ${shortDate(new Date().toISOString().slice(0, 10))}`, body: words, project: code },
      });
    }
    await api(`/api/projects/${encodeURIComponent(code)}/checkin`, { body: {} });
    drafts.delete(code);
    return words ? `บันทึก Check-in ของ ${code} พร้อมโน้ตแล้ว` : `บันทึก Check-in ของ ${code} แล้ว`;
  });
}

/** Run one write with its button showing progress, then toast and re-read. */
async function send(button: HTMLElement | null, write: () => Promise<string>) {
  if (button?.hasAttribute("loading")) return;
  button?.setAttribute("loading", "");
  try {
    ctx.toast(await write(), "success");
  } catch (err) {
    ctx.toast(errorText(err), "danger");
  } finally {
    button?.removeAttribute("loading");
  }
  ctx.reload();
}
