import {
  HEALTHS,
  PHASES,
  PRIORITIES,
  TICKET_STATUSES,
  type Health,
  type Phase,
  type Project,
  type Ticket,
  type TicketStatus,
  type TicketSummary,
} from "../src/core/domain.ts";
import type { ActivityEntry } from "../src/core/agent-domain.ts";
import { agentViews, initAgents, onAgentChange, renderActivityEntry, resyncAgents } from "./agents.ts";
import { connectLive, createRenderGuard } from "./live.ts";
import { inboxChip, inboxViews, initInbox, onInboxChange, renderInboxKpis, renderProjectTodos, resyncInbox } from "./inbox.ts";

/* ===== API (the page only talks to the REST adapter) ===== */

class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(path, {
    method: init?.method ?? "GET",
    headers: init?.body === undefined ? undefined : { "content-type": "application/json" },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data?.error?.message ?? `HTTP ${res.status}`);
  return data as T;
}

/* ===== State ===== */

type ProjectTab = "tickets" | "timeline";
type ProjectPage = {
  code: string;
  project?: Project;
  tickets: Ticket[];
  activity: ActivityEntry[];
  tab: ProjectTab;
  error?: string;
};

const state = {
  projects: [] as Project[],
  loadError: "" as string,
  /** The ระบบ page being shown (#/p/<code>), if any. */
  page: null as ProjectPage | null,
};

/* ===== Routing (hash based: #/overview, later #/inbox, #/p/<code> …) ===== */

type View = { id: string; label: string; render: () => string; badge?: () => number };

const VIEWS: View[] = [
  { id: "overview", label: "Command Center", render: renderOverview },
  ...inboxViews,
  ...agentViews,
];
const DEFAULT_VIEW = "overview";

function currentView(): View {
  const id = location.hash.replace(/^#\/?/, "").split("/")[0] || "";
  return VIEWS.find((v) => v.id === id) ?? VIEWS.find((v) => v.id === DEFAULT_VIEW)!;
}

/** The ระบบ code when the hash is `#/p/<code>`, else null. */
function projectRoute(): string | null {
  const match = location.hash.match(/^#\/p\/([^/]+)$/);
  return match ? decodeURIComponent(match[1]!).toUpperCase() : null;
}

window.addEventListener("hashchange", onRoute);

function onRoute() {
  const code = projectRoute();
  if (code) {
    if (state.page?.code !== code) {
      state.page = { code, tickets: [], activity: [], tab: "tickets" };
      loadProjectPage(code);
    }
  } else {
    state.page = null;
    load();
  }
  render();
}

/* ===== Rendering ===== */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function render() {
  const code = projectRoute();
  const view = code ? null : currentView();
  if (view && location.hash !== `#/${view.id}`) {
    history.replaceState(null, "", `#/${view.id}`);
  }
  $("viewTabs").innerHTML = VIEWS.map(
    (v) =>
      `<a class="tab" href="#/${v.id}" ${v.id === view?.id ? 'aria-current="page"' : ""}>${esc(v.label)}${tabBadge(v)}</a>`,
  ).join("");
  $("mainView").innerHTML = code ? renderProjectPage(code) : view!.render();
}

function tabBadge(v: View): string {
  const n = v.badge?.() ?? 0;
  return n ? ` <span class="tab-badge">${n}</span>` : "";
}

function renderOverview(): string {
  if (state.loadError) {
    return `<div class="panel empty"><h2>โหลดข้อมูลไม่สำเร็จ</h2><p class="muted">${esc(state.loadError)}</p></div>`;
  }
  if (state.projects.length === 0) {
    return `
      <div class="panel empty">
        <h2>ยังไม่มีระบบบนบอร์ด</h2>
        <p class="muted">เพิ่มระบบแรกเพื่อเริ่มติดตามงาน</p>
        <button type="button" class="btn btn-ghost" data-open-add>เพิ่มระบบใหม่</button>
      </div>`;
  }
  return `<div class="stack">${renderInboxKpis()}<div class="grid-cards">${state.projects.map(renderProjectCard).join("")}</div></div>`;
}

function renderProjectCard(p: Project): string {
  const updated = updatedLabel(p.daysSinceUpdate);
  return `
    <article class="project-card" data-code="${esc(p.code)}">
      <div class="card-top">
        <div class="card-id">
          <span class="code-tag">${esc(p.code)}</span>
          ${p.category ? `<span class="category">${esc(p.category)}</span>` : ""}
        </div>
        <span class="pill ${healthClass(p.health)}"><span class="dot"></span>${esc(p.health)}</span>
      </div>
      <h3>${esc(p.name)}</h3>
      <div class="pills">
        <span class="pill ${phaseClass(p.phase)}">${esc(p.phase)}</span>
        ${p.stale ? `<span class="pill pill-warning">นิ่ง ${p.daysSinceUpdate} วัน</span>` : ""}
        ${inboxChip(p.code)}
      </div>
      ${progressBlock(p)}
      ${ticketChips(p.tickets)}
      <div class="focus-box">
        <div><span class="label">Next Focus: </span><span class="value">${p.nextFocus ? esc(p.nextFocus) : '<span class="label">—</span>'}</span></div>
        ${p.blocker ? `<div class="blocker"><b>Blocker: </b>${esc(p.blocker)}</div>` : ""}
      </div>
      <div class="card-foot">
        <span>ส่ง ${shortDate(p.targetDate)} · <span class="${p.stale ? "stale-text" : ""}">${updated}</span></span>
        <a class="link" href="${projectHref(p.code)}">เปิดดู Tickets ›</a>
      </div>
    </article>`;
}

function projectHref(code: string) {
  return `#/p/${encodeURIComponent(code)}`;
}

function progressBlock(p: Project) {
  const pct = p.tickets.progress;
  return `
    <div class="progress">
      <div class="progress-head">
        <span class="muted">ความคืบหน้า (${p.tickets.total} Tickets)</span>
        <b>${pct}%</b>
      </div>
      <div class="bar"><div class="${healthClass(p.health)}-fill" style="width:${pct}%"></div></div>
    </div>`;
}

function ticketChips(t: TicketSummary) {
  return `
    <div class="pills">
      <span class="chip pill-info">ทำอยู่ ${t.active}</span>
      <span class="chip pill-muted">รอทำ ${t.queued}</span>
      <span class="chip pill-success">เสร็จ ${t.done}/${t.total}</span>
      ${t.draft ? `<span class="chip pill-draft">Draft ${t.draft}</span>` : ""}
    </div>`;
}

function healthClass(h: Health) {
  return h === "On Track" ? "pill-success" : h === "At Risk" ? "pill-warning" : "pill-error";
}

function phaseClass(phase: Phase) {
  if (phase === "Deployed / Live") return "pill-success";
  if (phase === "In Development" || phase === "Testing / UAT") return "pill-info";
  return "pill-muted";
}

function updatedLabel(days: number) {
  return days === 0 ? "อัปเดตวันนี้" : `อัปเดต ${days} วันที่แล้ว`;
}

const THAI_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

function shortDate(iso: string | null) {
  if (!iso) return "-";
  const [y, m, d] = iso.split("-");
  return `${Number(d)} ${THAI_MONTHS[Number(m) - 1]} ${y!.slice(2)}`;
}

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

function toast(message: string) {
  const el = $("toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 2600);
}

/* ===== หน้าระบบ (#/p/<code>) ===== */

const STATUS_LABEL: Record<TicketStatus, string> = {
  draft: "Draft",
  queued: "ต้องทำ",
  "in-progress": "กำลังทำ",
  "in-review": "รอรีวิว PR",
  unclear: "รอคุณตัดสิน",
  done: "เสร็จ",
};

/** Board columns; dropping a Ticket on a column sets the column's status. */
const COLUMNS: { status: TicketStatus; shows: TicketStatus[] }[] = [
  { status: "queued", shows: ["queued"] },
  { status: "in-progress", shows: ["in-progress", "unclear"] },
  { status: "in-review", shows: ["in-review"] },
  { status: "done", shows: ["done"] },
];

async function loadProjectPage(code: string, live = false) {
  try {
    const [{ project }, { tickets }, { activity }] = await Promise.all([
      api<{ project: Project }>(`/api/projects/${encodeURIComponent(code)}`),
      api<{ tickets: Ticket[] }>(`/api/projects/${encodeURIComponent(code)}/tickets`),
      api<{ activity: ActivityEntry[] }>(`/api/activity?project=${encodeURIComponent(code)}`),
    ]);
    if (state.page?.code !== code) return;
    state.page = { ...state.page, project, tickets, activity, error: undefined };
  } catch (err) {
    if (state.page?.code !== code) return;
    state.page = { ...state.page, error: err instanceof Error ? err.message : String(err) };
  }
  if (live) {
    liveRender();
    liveRenderTicket();
    return;
  }
  render();
  if (ticketDialog.open && openRef) renderTicketDialog();
}

function renderProjectPage(code: string): string {
  const page = state.page;
  const back = `<a class="back-link" href="#/overview">← Command Center</a>`;
  if (!page || page.code !== code || (!page.project && !page.error)) {
    return `${back}<div class="panel empty"><p class="muted">กำลังโหลด ${esc(code)}…</p></div>`;
  }
  if (!page.project) {
    return `${back}<div class="panel empty"><h2>เปิดระบบ ${esc(code)} ไม่ได้</h2><p class="muted">${esc(page.error ?? "")}</p></div>`;
  }
  const p = page.project;
  return `
    <div class="project-page">
      ${back}
      ${renderProjectHead(p)}
      <div class="project-layout">
        <div class="min-w-0">
          <nav class="page-tabs" aria-label="ส่วนของหน้าระบบ">
            ${pageTab(page, "tickets", "Tickets", page.tickets.length)}
            ${pageTab(page, "timeline", "ไทม์ไลน์", page.activity.length)}
          </nav>
          ${page.tab === "tickets" ? renderTicketBoard(page.tickets) : renderTimeline(page.activity)}
        </div>
        <aside class="side">${renderSide(p, page.tickets)}</aside>
      </div>
    </div>`;
}

function pageTab(page: ProjectPage, tab: ProjectTab, label: string, count: number) {
  return `<button type="button" class="page-tab" data-page-tab="${tab}" ${page.tab === tab ? 'aria-current="true"' : ""}>${label} <span class="muted">${count}</span></button>`;
}

function renderTimeline(activity: ActivityEntry[]) {
  return `
    <div class="panel feed">
      ${activity.map(renderActivityEntry).join("") || '<div class="empty-sm muted">ยังไม่มีความเคลื่อนไหว</div>'}
      <form class="add-ticket timeline-note" data-add-note>
        <input name="text" placeholder="📝 จดบันทึก / อัปเดตความคืบหน้า แล้วกด Enter" autocomplete="off" aria-label="จดบันทึก" />
      </form>
    </div>`;
}

function renderProjectHead(p: Project) {
  const t = p.tickets;
  return `
    <header class="project-head">
      <div class="project-title">
        <div class="title-row">
          <h2>${esc(p.name)}</h2>
          <select class="inline-select" data-project-field="phase" aria-label="เฟส">
            ${PHASES.map((ph) => `<option ${ph === p.phase ? "selected" : ""}>${esc(ph)}</option>`).join("")}
          </select>
          <select class="inline-select ${healthClass(p.health)}" data-project-field="health" aria-label="สุขภาพงาน">
            ${HEALTHS.map((h) => `<option ${h === p.health ? "selected" : ""}>${esc(h)}</option>`).join("")}
          </select>
        </div>
        ${p.category ? `<div class="muted">${esc(p.category)}</div>` : ""}
        <div class="meta">
          <span class="code-tag">${esc(p.code)}</span>
          ${p.links.repo ? `<span>📁 <code>${esc(p.links.repo)}</code></span>` : ""}
          <span>🗓 กำหนดส่ง ${shortDate(p.targetDate)}</span>
          <span class="${p.stale ? "stale-text" : ""}">🕒 ${updatedLabel(p.daysSinceUpdate)}</span>
          ${p.stack.map((s) => `<span class="stack-tag">${esc(s)}</span>`).join("")}
        </div>
      </div>
      <div class="project-progress">
        <div class="progress-head"><span class="muted">ความคืบหน้า</span><b class="big">${t.progress}%</b></div>
        <div class="bar"><div class="${healthClass(p.health)}-fill" style="width:${t.progress}%"></div></div>
        <div class="muted small">${t.done}/${t.total} Tickets เสร็จ${t.draft ? ` · <span class="draft-text">+${t.draft} draft</span>` : ""}</div>
      </div>
    </header>`;
}

function renderTicketBoard(tickets: Ticket[]) {
  const drafts = tickets.filter((t) => t.status === "draft");
  return `
    <div class="ticket-board">
      ${COLUMNS.map((col) => {
        const list = col.shows.flatMap((s) => tickets.filter((t) => t.status === s));
        return `
          <section class="ticket-col" data-drop-status="${col.status}">
            <h3><span class="dot status-${col.status}"></span>${STATUS_LABEL[col.status]} <span class="muted">${list.length}</span></h3>
            <div class="ticket-list">${list.map(renderTicketCard).join("")}</div>
            ${
              col.status === "queued"
                ? `<form class="add-ticket" data-add-ticket>
                     <input name="title" placeholder="＋ เพิ่ม Ticket แล้วกด Enter" autocomplete="off" aria-label="เพิ่ม Ticket" />
                   </form>
                   ${drafts.length ? `<div class="draft-list"><div class="draft-text small">Draft รอตรวจ ${drafts.length}</div>${drafts.map(renderTicketCard).join("")}</div>` : ""}`
                : ""
            }
          </section>`;
      }).join("")}
    </div>`;
}

function renderTicketCard(t: Ticket) {
  const acDone = t.ac.filter((a) => a.done).length;
  const waiting = t.blocked && t.status !== "done";
  return `
    <article class="ticket-card ${waiting ? "is-blocked" : ""}" draggable="true" data-ref="${esc(t.ref)}" tabindex="0">
      ${t.status === "unclear" || t.status === "draft" ? `<span class="chip ${statusPill(t.status)}">${STATUS_LABEL[t.status]}</span>` : ""}
      <div class="ticket-title ${t.status === "done" ? "is-done" : ""}">${esc(t.title)}</div>
      <div class="ticket-meta">
        <span class="mono"><b>${esc(t.ref)}</b></span>
        <span class="chip ${priorityPill(t.priority)}">${t.priority}</span>
        ${t.ac.length ? `<span class="muted">AC ${acDone}/${t.ac.length}</span>` : ""}
        ${waiting ? `<span class="muted" title="รอ ${esc(t.blockedBy.join(", "))}">⛓ ${esc(t.blockedBy.join(", "))}</span>` : ""}
        <span class="spacer"></span>
        ${t.by ? `<span class="muted">${esc(t.by)}</span>` : ""}
      </div>
    </article>`;
}

function renderSide(p: Project, tickets: Ticket[]) {
  const phaseIdx = PHASES.indexOf(p.phase);
  const running = tickets.filter((t) => t.status === "in-progress");
  const inReview = tickets.filter((t) => t.status === "in-review");
  return `
    ${renderProjectTodos(p.code)}
    ${
      p.blocker
        ? `<section class="side-box side-error">
             <h3>ติดปัญหา</h3>
             <div>${esc(p.blocker)}</div>
             <button type="button" class="btn btn-outline btn-sm" data-clear-blocker>✓ แก้แล้ว</button>
           </section>`
        : ""
    }
    <section class="side-box">
      <h3>ขั้นถัดไป</h3>
      <div class="editable" contenteditable="true" spellcheck="false" data-next-focus role="textbox" aria-label="ขั้นถัดไป">${esc(p.nextFocus)}</div>
      <div class="muted small">คลิกเพื่อแก้ · Agent อ่านค่านี้ตอนเริ่มงาน</div>
    </section>
    <section class="side-box">
      <h3>Milestones</h3>
      ${PHASES.map((ph, i) => {
        const done = i < phaseIdx;
        const current = i === phaseIdx;
        return `<button type="button" class="milestone ${done ? "is-done" : ""} ${current ? "is-current" : ""}" data-set-phase="${esc(ph)}">
                  <span class="box">${done ? "✓" : ""}</span><span>${esc(ph)}</span>
                </button>`;
      }).join("")}
    </section>
    <section class="side-box">
      <h3>Git</h3>
      <dl class="git">
        <dt>Repo</dt><dd>${p.links.repo ? `<code>${esc(p.links.repo)}</code>` : "—"}</dd>
        <dt>กำลังทำ</dt><dd>${running.length ? running.map((t) => `<div class="mono">${esc(t.ref)}</div>`).join("") : "—"}</dd>
        <dt>รอรีวิว PR</dt><dd>${inReview.length ? inReview.map((t) => `<div class="mono">${esc(t.ref)}</div>`).join("") : "0"}</dd>
      </dl>
    </section>`;
}

function statusPill(s: TicketStatus) {
  if (s === "done") return "pill-success";
  if (s === "unclear") return "pill-warning";
  if (s === "draft") return "pill-draft";
  if (s === "queued") return "pill-muted";
  return "pill-info";
}

function priorityPill(p: string) {
  return p === "P1" ? "pill-error" : p === "P2" ? "pill-warning" : "pill-muted";
}

async function patchProject(patch: Partial<Project>, message: string) {
  const page = state.page;
  if (!page?.project) return;
  try {
    const { project } = await api<{ project: Project }>(`/api/projects/${encodeURIComponent(page.code)}`, {
      method: "PATCH",
      body: patch,
    });
    if (state.page === page) page.project = project;
    toast(message);
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err));
  }
  render();
  await loadProjectPage(page.code);
}

async function patchTicket(ref: string, patch: Record<string, unknown>, message?: string) {
  try {
    await api<{ ticket: Ticket }>(`/api/tickets/${encodeURIComponent(ref)}`, { method: "PATCH", body: patch });
    if (message) toast(message);
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err));
  }
  // Re-read so progress, Blocked by and the header stay in step with the server.
  if (state.page) await loadProjectPage(state.page.code);
}

const mainView = $("mainView");

mainView.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  const card = target.closest<HTMLElement>(".project-card");
  if (card && !target.closest("a, button")) {
    location.hash = projectHref(card.dataset.code!);
    return;
  }
  const ticket = target.closest<HTMLElement>(".ticket-card");
  if (ticket) return openTicket(ticket.dataset.ref!);
  const tab = target.closest<HTMLElement>("[data-page-tab]");
  if (tab && state.page) {
    state.page.tab = tab.dataset.pageTab as ProjectTab;
    return render();
  }
  const phase = target.closest<HTMLElement>("[data-set-phase]");
  if (phase) return void patchProject({ phase: phase.dataset.setPhase as Phase }, `เปลี่ยนเฟสเป็น ${phase.dataset.setPhase}`);
  if (target.closest("[data-clear-blocker]")) {
    const health = state.page?.project?.health === "Blocked" ? { health: "On Track" as Health } : {};
    return void patchProject({ blocker: "", ...health }, "เคลียร์ Blocker แล้ว");
  }
});

mainView.addEventListener("keydown", (e) => {
  const ticket = (e.target as HTMLElement).closest<HTMLElement>(".ticket-card");
  if (ticket && e.key === "Enter") openTicket(ticket.dataset.ref!);
});

mainView.addEventListener("change", (e) => {
  const el = e.target as HTMLSelectElement;
  const field = el.dataset.projectField;
  if (field === "phase") patchProject({ phase: el.value as Phase }, `เปลี่ยนเฟสเป็น ${el.value}`);
  if (field === "health") patchProject({ health: el.value as Health }, `เปลี่ยนสุขภาพงานเป็น ${el.value}`);
});

mainView.addEventListener(
  "blur",
  (e) => {
    const el = e.target as HTMLElement;
    if (!el.matches?.("[data-next-focus]")) return;
    const value = el.innerText.trim();
    if (value !== state.page?.project?.nextFocus) patchProject({ nextFocus: value }, "บันทึกขั้นถัดไปแล้ว");
  },
  true,
);

mainView.addEventListener("submit", async (e) => {
  const note = (e.target as HTMLElement).closest<HTMLFormElement>("[data-add-note]");
  if (note && state.page) {
    e.preventDefault();
    const text = note.querySelector<HTMLInputElement>("input")!.value.trim();
    if (!text) return;
    const code = state.page.code;
    try {
      await api("/api/activity", { method: "POST", body: { project: code, text } });
    } catch (err) {
      return toast(err instanceof Error ? err.message : String(err));
    }
    await loadProjectPage(code);
    mainView.querySelector<HTMLInputElement>("[data-add-note] input")?.focus();
    return;
  }
  const form = (e.target as HTMLElement).closest<HTMLFormElement>("[data-add-ticket]");
  if (!form || !state.page) return;
  e.preventDefault();
  const input = form.querySelector<HTMLInputElement>("input")!;
  const title = input.value.trim();
  if (!title) return;
  const code = state.page.code;
  try {
    // A Ticket added by hand goes straight into the queue.
    const { ticket } = await api<{ ticket: Ticket }>(`/api/projects/${encodeURIComponent(code)}/tickets`, {
      method: "POST",
      body: { title, status: "queued" },
    });
    toast(`เพิ่ม ${ticket.ref} เข้าคิวแล้ว`);
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err));
    return;
  }
  await loadProjectPage(code);
  mainView.querySelector<HTMLInputElement>("[data-add-ticket] input")?.focus();
});

// Drag a Ticket onto another column to change its status.
let draggingRef: string | null = null;

mainView.addEventListener("dragstart", (e) => {
  const card = (e.target as HTMLElement).closest<HTMLElement>(".ticket-card");
  if (!card) return;
  draggingRef = card.dataset.ref!;
  card.classList.add("is-dragging");
  e.dataTransfer?.setData("text/plain", draggingRef);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
});

mainView.addEventListener("dragend", (e) => {
  (e.target as HTMLElement).closest?.(".ticket-card")?.classList.remove("is-dragging");
  draggingRef = null;
  mainView.querySelectorAll(".drag-over").forEach((el) => el.classList.remove("drag-over"));
});

mainView.addEventListener("dragover", (e) => {
  const col = (e.target as HTMLElement).closest<HTMLElement>("[data-drop-status]");
  if (!col || !draggingRef) return;
  e.preventDefault();
  mainView.querySelectorAll(".drag-over").forEach((el) => el !== col && el.classList.remove("drag-over"));
  col.classList.add("drag-over");
});

mainView.addEventListener("drop", (e) => {
  const col = (e.target as HTMLElement).closest<HTMLElement>("[data-drop-status]");
  const ref = draggingRef;
  if (!col || !ref) return;
  e.preventDefault();
  col.classList.remove("drag-over");
  const status = col.dataset.dropStatus as TicketStatus;
  const ticket = state.page?.tickets.find((t) => t.ref === ref);
  const column = COLUMNS.find((c) => c.status === status)!;
  if (!ticket || column.shows.includes(ticket.status)) return;
  ticket.status = status; // optimistic; patchTicket re-reads from the server
  render();
  patchTicket(ref, { status }, `ย้าย ${ref} → ${STATUS_LABEL[status]}`);
});

/* ===== Ticket dialog ===== */

const ticketDialog = $<HTMLDialogElement>("ticketDialog");
let openRef: string | null = null;

function openTicket(ref: string) {
  openRef = ref;
  renderTicketDialog();
  if (!ticketDialog.open) ticketDialog.showModal();
}

function renderTicketDialog() {
  const t = state.page?.tickets.find((x) => x.ref === openRef);
  if (!t) {
    ticketDialog.close();
    return;
  }
  const acDone = t.ac.filter((a) => a.done).length;
  ticketDialog.innerHTML = `
    <div class="dialog-head">
      <div class="ticket-head">
        <div class="ticket-meta">
          <span class="chip ${statusPill(t.status)}">${STATUS_LABEL[t.status]}</span>
          <span class="mono"><b>${esc(t.ref)}</b></span>
          ${t.blocked && t.status !== "done" ? `<span class="chip pill-warning">ถูกบล็อก</span>` : ""}
        </div>
        <input class="title-input" data-tfield="title" value="${esc(t.title)}" aria-label="ชื่อ Ticket" />
      </div>
      <button type="button" class="icon-btn" data-close-ticket aria-label="ปิด">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
      </button>
    </div>
    <div class="dialog-body">
      <label class="field">
        <span>รายละเอียด</span>
        <textarea data-tfield="detail" rows="3" placeholder="ยังไม่มีรายละเอียด">${esc(t.detail)}</textarea>
      </label>
      <div class="field">
        <span>Acceptance criteria ${t.ac.length ? `(${acDone}/${t.ac.length})` : ""}</span>
        ${t.ac.length ? `<ul class="ac-list">${t.ac.map((a, i) => `<li><label><input type="checkbox" data-ac="${i}" ${a.done ? "checked" : ""} /> <span class="${a.done ? "is-done" : ""}">${esc(a.text)}</span></label></li>`).join("")}</ul>` : ""}
        <form data-add-ac class="add-ticket"><input name="text" placeholder="＋ เพิ่ม AC แล้วกด Enter" autocomplete="off" aria-label="เพิ่ม AC" /></form>
      </div>
      <div class="grid-2">
        <label class="field">
          <span>สถานะ (เปลี่ยนเอง)</span>
          <select data-tfield="status">${TICKET_STATUSES.map((s) => `<option value="${s}" ${s === t.status ? "selected" : ""}>${STATUS_LABEL[s]} · ${s}</option>`).join("")}</select>
        </label>
        <label class="field">
          <span>Priority</span>
          <select data-tfield="priority">${PRIORITIES.map((p) => `<option ${p === t.priority ? "selected" : ""}>${p}</option>`).join("")}</select>
        </label>
        <label class="field">
          <span>ผู้วางแผน</span>
          <input value="${esc(t.plannedBy === "owner" ? "คุณ" : t.plannedBy)}" readonly />
        </label>
        <label class="field">
          <span>ผู้ทำ</span>
          <input data-tfield="by" value="${esc(t.by)}" placeholder="เช่น claude-code" />
        </label>
      </div>
      <label class="field">
        <span>Blocked by (ref คั่นด้วยจุลภาค)</span>
        <input data-tfield="blockedBy" class="mono upper" value="${esc(t.blockedBy.join(", "))}" placeholder="เช่น ${esc(t.project)}-1" />
      </label>
      <div class="field">
        <span>ประวัติสถานะ</span>
        <ol class="history">${t.history
          .slice()
          .reverse()
          .map((h) => `<li>${h.from ? `${STATUS_LABEL[h.from]} → ` : "สร้างเป็น "}${STATUS_LABEL[h.to]} <span class="muted">· ${h.actor === "owner" ? "คุณ" : esc(h.actor)} · ${new Date(h.at).toLocaleString("th-TH")}</span></li>`)
          .join("")}</ol>
      </div>
    </div>`;
}

ticketDialog.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  if (target.closest("[data-close-ticket]") || target === ticketDialog) ticketDialog.close();
});

ticketDialog.addEventListener("change", (e) => {
  const el = e.target as HTMLInputElement;
  const t = state.page?.tickets.find((x) => x.ref === openRef);
  if (!t) return;
  if (el.dataset.ac !== undefined) {
    const i = Number(el.dataset.ac);
    const ac = t.ac.map((a, j) => (j === i ? { ...a, done: el.checked } : a));
    return void patchTicket(t.ref, { ac });
  }
  const field = el.dataset.tfield;
  if (!field) return;
  if (field === "blockedBy") {
    const refs = el.value.split(",").map((s) => s.trim()).filter(Boolean);
    return void patchTicket(t.ref, { blockedBy: refs }, `อัปเดต Blocked by ของ ${t.ref}`);
  }
  if (field === "status") return void patchTicket(t.ref, { status: el.value }, `${t.ref} → ${STATUS_LABEL[el.value as TicketStatus]}`);
  patchTicket(t.ref, { [field]: el.value });
});

ticketDialog.addEventListener("submit", (e) => {
  const form = (e.target as HTMLElement).closest<HTMLFormElement>("[data-add-ac]");
  const t = state.page?.tickets.find((x) => x.ref === openRef);
  if (!form || !t) return;
  e.preventDefault();
  const text = form.querySelector<HTMLInputElement>("input")!.value.trim();
  if (text) patchTicket(t.ref, { ac: [...t.ac, { text, done: false }] });
});

ticketDialog.addEventListener("close", () => {
  openRef = null;
});

/* ===== Add ระบบ ===== */

const dialog = $<HTMLDialogElement>("addDialog");
const form = $<HTMLFormElement>("addForm");
const formError = $("addError");

$<HTMLSelectElement>("phaseSelect").innerHTML = PHASES.map((p) => `<option value="${p}">${p}</option>`).join("");
$<HTMLSelectElement>("healthSelect").innerHTML = HEALTHS.map((h) => `<option value="${h}">${h}</option>`).join("");

function openAdd() {
  form.reset();
  formError.hidden = true;
  dialog.showModal();
  form.querySelector<HTMLInputElement>('[name="name"]')!.focus();
}

$("openAddBtn").addEventListener("click", openAdd);
document.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  if (target.closest("[data-open-add]")) openAdd();
  if (target.closest("[data-close]")) dialog.close();
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!form.reportValidity()) return;
  const data = new FormData(form);
  const text = (k: string) => String(data.get(k) ?? "").trim();
  const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
  submit.disabled = true;
  try {
    const { project } = await api<{ project: Project }>("/api/projects", {
      method: "POST",
      body: {
        code: text("code").toUpperCase(),
        name: text("name"),
        category: text("category"),
        phase: text("phase"),
        health: text("health"),
        nextFocus: text("nextFocus"),
        blocker: text("blocker"),
        stack: text("stack").split(",").map((s) => s.trim()).filter(Boolean),
        targetDate: text("targetDate") || null,
      },
    });
    state.projects.push(project);
    dialog.close();
    if (currentView().id !== "overview") location.hash = "#/overview";
    render();
    toast(`เพิ่ม ${project.code} เข้าบอร์ดแล้ว`);
  } catch (err) {
    formError.textContent = err instanceof Error ? err.message : String(err);
    formError.hidden = false;
  } finally {
    submit.disabled = false;
  }
});

/* ===== Theme ===== */

$("themeBtn").addEventListener("click", () => {
  const root = document.documentElement;
  const dark = root.dataset.theme !== "dark";
  if (dark) root.dataset.theme = "dark";
  else delete root.dataset.theme;
  localStorage.setItem("devboard-theme", dark ? "dark" : "light");
});

/* ===== Boot ===== */

async function load(live = false) {
  try {
    state.projects = (await api<{ projects: Project[] }>("/api/projects")).projects;
    state.loadError = "";
  } catch (err) {
    state.loadError = err instanceof Error ? err.message : String(err);
  }
  if (live) liveRender();
  else render();
}

/* ===== Live updates ===== */

/** Re-render for a pushed change, without wiping a field being typed in or a drag. */
const liveRender = createRenderGuard(() => $("mainView"), render);
/** Same for the open Ticket dialog: wait until focus leaves its fields. */
const liveRenderTicket = createRenderGuard(
  () => ticketDialog,
  () => ticketDialog.open && openRef && renderTicketDialog(),
);

function applyProjectChange(project: Project) {
  const i = state.projects.findIndex((p) => p.code === project.code);
  if (i === -1) state.projects.push(project);
  else state.projects[i] = project;
}

/** One write can push several changes (Ticket + ระบบ + Activity); refetch the ระบบ page once. */
let pageRefetch: ReturnType<typeof setTimeout> | undefined;
function refetchPageSoon(code: string) {
  clearTimeout(pageRefetch);
  pageRefetch = setTimeout(() => state.page?.code === code && loadProjectPage(code, true), 50);
}

function setLive(online: boolean) {
  const el = $("liveStatus");
  el.dataset.online = String(online);
  el.title = online ? "อัปเดตสด" : "ขาดการเชื่อมต่อ — กำลังเชื่อมต่อใหม่";
  el.lastElementChild!.textContent = online ? "สด" : "กำลังเชื่อมต่อใหม่…";
}

onRoute();
initAgents({ render, liveRender, toast, projects: () => state.projects, currentViewId: () => currentView().id });
initInbox({ render, liveRender, toast, projects: () => state.projects });
connectLive({
  change(change) {
    if (change.toast) toast(change.toast);
    if (change.type.startsWith("project.") && change.data) {
      applyProjectChange(change.data as Project);
      if (!state.page) liveRender();
    }
    if (state.page && change.project === state.page.code) refetchPageSoon(state.page.code);
    onAgentChange(change);
    onInboxChange(change);
  },
  resync() {
    if (state.page) loadProjectPage(state.page.code, true);
    load(true);
    resyncAgents();
    resyncInbox();
  },
  status: setLive,
});
