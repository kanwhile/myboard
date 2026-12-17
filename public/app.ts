import {
  HEALTHS,
  PHASES,
  PRIORITIES,
  TICKET_STATUSES,
  isImageType,
  type Health,
  type Phase,
  type Project,
  type Ticket,
  type TicketAttachment,
  type TicketStatus,
  type TicketSummary,
} from "../src/core/domain.ts";
import type { ActivityEntry } from "../src/core/agent-domain.ts";
import { agentViews, initAgents, onAgentChange, projectAgents, renderActivityEntry, renderProjectAgents, resyncAgents } from "./agents.ts";
import { connectLive, createRenderGuard } from "./live.ts";
import { initMachines, onMachineChange, renderRunTargets, resyncMachines } from "./machines.ts";
import {
  attentionItems,
  inboxChip,
  inboxSummary,
  inboxViews,
  initInbox,
  onInboxChange,
  openTodos,
  renderProjectTodos,
  resyncInbox,
} from "./inbox.ts";
import { initNotes, liftButton, notesViews, onNoteChange, projectNotes, renderProjectNotes, resyncNotes } from "./notes.ts";
import { initOverview, overviewViews } from "./overview.ts";
import { attentionViews, initAttention } from "./attention.ts";
import { MENUS, PROJECT_MENU, menuOf, menuTarget, viewFromHash, visit, type Menu } from "./nav.ts";
import { todayViews } from "./today.ts";
import { draftApproveButton, initPlans, onPlanChange, renderPlanBars, resyncPlans } from "./plans.ts";
import { ask, countBadge, pill, fromOptionValue, optionValue, toast, toggleTheme, type Tone } from "./kit.ts";
import { imageMarkdown, linkMarkdown, renderMarkdown } from "./markdown.ts";
import { initQueue, onQueueChange, pickTicket, prPill, queueViews, requeueButton, resyncQueue, runButton, runCommand, runStatus, stepBar } from "./queue.ts";
import { api, apiText, codeTag, esc, healthTone, phaseTone, projectHref, refProject, shortDate, ticketHref, updatedLabel } from "./format.ts";



/* ===== State ===== */

type ProjectTab = "tickets" | "timeline" | "notes" | "agents";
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
  /** The ระบบ page being shown (#/p/<code>, or one of its Tickets at #/p/<code>/<ref>), if any. */
  page: null as ProjectPage | null,
};

/* ===== Routing (hash based: #/overview, #/inbox, #/p/<code>, #/p/<code>/<ref> …) ===== */

type View = { id: string; label: string; render: () => string; badge?: () => number };

const VIEWS: View[] = [
  ...todayViews,
  overviewViews.overview,
  ...inboxViews,
  overviewViews.pipeline,
  ...attentionViews,
  overviewViews.roadmap,
  ...queueViews,
  ...notesViews,
  ...agentViews,
];
const VIEW_IDS = VIEWS.map((v) => v.id);

function currentView(): View {
  // `#/<view>` (or `#/<view>/<sub>`) with an optional `?query` (the overview views keep their filters there).
  const id = viewFromHash(location.hash, VIEW_IDS);
  return VIEWS.find((v) => v.id === id)!;
}

const PROJECT_ROUTE = /^#\/p\/([^/]+)(?:\/([^/]+))?$/;

/** The ระบบ code when the hash is `#/p/<code>` or `#/p/<code>/<ref>`, else null. */
function projectRoute(): string | null {
  const match = location.hash.match(PROJECT_ROUTE);
  return match ? decodeURIComponent(match[1]!).toUpperCase() : null;
}

/** The Ticket ref when the hash is `#/p/<code>/<ref>`, else null. */
function ticketRoute(): string | null {
  const ref = location.hash.match(PROJECT_ROUTE)?.[2];
  return ref ? decodeURIComponent(ref).toUpperCase() : null;
}

/** The view the route shows; "project" on a ระบบ page. */
function routeView(): string {
  return projectRoute() ? "project" : currentView().id;
}

window.addEventListener("hashchange", onRoute);

/** The Ticket page last shown, so opening another one starts fresh. */
let shownRef: string | null = null;
/** The open Ticket was reached from its ระบบ page (a history entry Back can return to). */
let cameFromBoard = false;

function onRoute() {
  const code = projectRoute();
  const wasBoard = !!state.page && !shownRef && state.page.code === code;
  if (code) {
    if (state.page?.code !== code) {
      state.page = { code, tickets: [], activity: [], tab: "tickets" };
      loadProjectPage(code);
    }
  } else {
    state.page = null;
    load();
  }
  const ref = ticketRoute();
  const opened = ref !== shownRef;
  if (opened) {
    if (!shownRef) cameFromBoard = wasBoard;
    shownRef = ref;
    detailMode = null;
  }
  render();
}

/* ===== Rendering ===== */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

type TabGroup = HTMLElement & { active: string };

/* The top menu: seven menus, each holding one or more views as sub-tabs (nav.ts). */
const menuTabs = $<TabGroup>("menuTabs");
menuTabs.innerHTML = MENUS.map(
  (m) => `<wa-tab slot="nav" panel="${m.id}">${esc(m.label)}<span class="menu-count" data-menu-count="${m.id}"></span></wa-tab>`,
).join("");
const subTabs = $<TabGroup>("subTabs");

// A tab the user picks becomes the route; syncing `active` to the route below
// emits the same event with the route's own tab, which is ignored.
menuTabs.addEventListener("wa-tab-show", (e) => {
  if (e.target !== menuTabs) return;
  const menu = MENUS.find((m) => m.id === (e as CustomEvent<{ name: string }>).detail.name);
  if (menu && menu.id !== menuOf(routeView()).id) location.hash = `#/${menuTarget(menu)}`;
});
// On a ระบบ page the ระบบ menu is already lit; clicking it goes back to the views.
menuTabs.addEventListener("click", (e) => {
  const tab = (e.target as HTMLElement).closest("wa-tab");
  if (tab?.getAttribute("panel") === PROJECT_MENU && projectRoute()) location.hash = `#/${menuTarget(menuOf("project"))}`;
});
subTabs.addEventListener("wa-tab-show", (e) => {
  const view = (e as CustomEvent<{ name: string }>).detail.name;
  if (e.target === subTabs && view !== routeView()) location.hash = `#/${view}`;
});

/** Menu counts: the sum of the badges of the views a menu holds. */
function menuCount(menu: Menu): number {
  return menu.subs.reduce((n, s) => n + (VIEWS.find((v) => v.id === s.view)?.badge?.() ?? 0), 0);
}

/** Light the menu (and sub-tab) holding the current view; draw the sub-tabs when the menu changes. */
function renderNav() {
  const view = routeView();
  visit(view);
  const menu = menuOf(view);
  menuTabs.active = menu.id;
  for (const m of MENUS) {
    const n = menuCount(m);
    menuTabs.querySelector(`[data-menu-count="${m.id}"]`)!.innerHTML = n
      ? countBadge(m.countTone, n, { loud: m.countTone === "danger" })
      : "";
  }
  const showSubs = menu.subs.length > 1 && view !== "project";
  subTabs.hidden = !showSubs;
  if (!showSubs) return;
  if (subTabs.dataset.menu !== menu.id) {
    subTabs.dataset.menu = menu.id;
    subTabs.innerHTML = menu.subs
      .map((s) => `<wa-tab slot="nav" panel="${esc(s.view)}"><wa-icon name="${esc(s.icon)}"></wa-icon>${esc(s.label)}</wa-tab>`)
      .join("");
  }
  subTabs.active = view;
}

function render() {
  renderPage();
  renderTicketDrawer();
}

/** Everything but the Ticket drawer: the menu (counts, sub-tabs) and the view (or ระบบ page) in mainView. */
function renderPage() {
  const code = projectRoute();
  const view = code ? null : currentView();
  if (view && location.hash.split("?")[0] !== `#/${view.id}`) {
    history.replaceState(null, "", `#/${view.id}`);
  }
  renderNav();
  $("mainView").innerHTML = code ? renderProjectPage(code) : view!.render();
}

function renderProjectCard(p: Project): string {
  const updated = updatedLabel(p.daysSinceUpdate);
  return `
    <article class="project-card" data-code="${esc(p.code)}">
      <div class="card-top">
        <div class="card-id">
          ${codeTag(p.code)}
          ${p.category ? `<span class="category">${esc(p.category)}</span>` : ""}
        </div>
        ${pill(healthTone(p.health), p.health, { dot: true })}
      </div>
      <h3>${esc(p.name)}</h3>
      <div class="pills">
        ${pill(phaseTone(p.phase), p.phase)}
        ${p.stale ? pill("warning", `นิ่ง ${p.daysSinceUpdate} วัน`) : ""}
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

function progressBar(p: Project, label: string) {
  return `<wa-progress-bar value="${p.tickets.progress}" label="${esc(label)}" class="bar tone-${healthTone(p.health)}"></wa-progress-bar>`;
}

function progressBlock(p: Project) {
  return `
    <div class="progress">
      <div class="progress-head">
        <span class="muted">ความคืบหน้า (${p.tickets.total} Tickets)</span>
        <b>${p.tickets.progress}%</b>
      </div>
      ${progressBar(p, `ความคืบหน้า ${p.name}`)}
    </div>`;
}

function ticketChips(t: TicketSummary) {
  return `
    <div class="pills">
      ${pill("brand", `ทำอยู่ ${t.active}`)}
      ${pill("neutral", `รอทำ ${t.queued}`)}
      ${pill("success", `เสร็จ ${t.done}/${t.total}`)}
      ${t.draft ? pill("draft", `Draft ${t.draft}`) : ""}
    </div>`;
}

/** `<wa-option>`s for a fixed list; values are encoded because they may contain spaces. */
function options(values: readonly string[], label: (v: string) => string = (v) => v) {
  return values.map((v) => `<wa-option value="${optionValue(v)}">${esc(label(v))}</wa-option>`).join("");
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
}

function renderProjectPage(code: string): string {
  const page = state.page;
  const back = `<a class="back-link" href="#/overview">← Command Center</a>`;
  if (!page || page.code !== code || (!page.project && !page.error)) {
    return `${back}<div class="panel empty"><wa-spinner aria-hidden="true"></wa-spinner><p class="muted">กำลังโหลด ${esc(code)}…</p></div>`;
  }
  if (!page.project) {
    return `${back}<div class="panel empty"><h2>เปิดระบบ ${esc(code)} ไม่ได้</h2><p class="muted">${esc(page.error ?? "")}</p></div>`;
  }
  const p = page.project;
  return `
    <div class="project-page">
      ${back}
      ${renderProjectHead(p)}
      ${renderPlanBars(p.code)}
      <div class="project-layout">
        <wa-tab-group class="min-w-0 page-tabs" active="${page.tab}" aria-label="ส่วนของหน้าระบบ" without-scroll-controls>
          <wa-tab slot="nav" panel="tickets">Tickets<span class="muted count">${page.tickets.length}</span></wa-tab>
          <wa-tab slot="nav" panel="timeline">ไทม์ไลน์<span class="muted count">${page.activity.length}</span></wa-tab>
          <wa-tab slot="nav" panel="notes">โน้ต<span class="muted count">${projectNotes(p.code).length}</span></wa-tab>
          <wa-tab slot="nav" panel="agents">Agent<span class="muted count">${projectAgents(p.code, page.tickets).length}</span></wa-tab>
          <wa-tab-panel name="tickets">${renderTicketBoard(page.tickets)}</wa-tab-panel>
          <wa-tab-panel name="timeline">${renderTimeline(page.activity)}</wa-tab-panel>
          <wa-tab-panel name="notes">${renderProjectNotes(p.code)}</wa-tab-panel>
          <wa-tab-panel name="agents">${renderProjectAgents(p.code, page.tickets)}</wa-tab-panel>
        </wa-tab-group>
        <aside class="side">${renderSide(p, page.tickets)}</aside>
      </div>
    </div>`;
}

function renderTimeline(activity: ActivityEntry[]) {
  return `
    <div class="panel feed">
      ${
        activity
          // Only the owner's own lines can be kept as a note (not an Agent's, git's, or a wake log).
          .map((e) => renderActivityEntry(e, e.actor === "me" && !e.agent ? liftButton("activity", e.id) : ""))
          .join("") || '<div class="empty-sm muted">ยังไม่มีความเคลื่อนไหว</div>'
      }
      <form class="inline-add timeline-note" data-add-note>
        <wa-input name="text" size="s" class="sr-label" label="จดบันทึก" placeholder="จดบันทึก / อัปเดตความคืบหน้า แล้วกด Enter" autocomplete="off"></wa-input>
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
          <wa-select size="s" class="inline-select sr-label" label="เฟส" data-project-field="phase" value="${optionValue(p.phase)}">
            ${options(PHASES)}
          </wa-select>
          <wa-select size="s" class="inline-select sr-label tone-${healthTone(p.health)}" label="สุขภาพงาน" data-project-field="health" value="${optionValue(p.health)}">
            ${options(HEALTHS)}
          </wa-select>
        </div>
        ${p.category ? `<div class="muted">${esc(p.category)}</div>` : ""}
        <div class="meta">
          ${codeTag(p.code)}
          ${p.links.repo ? `<span><wa-icon name="folder"></wa-icon> <code>${esc(p.links.repo)}</code></span>` : ""}
          <span><wa-icon name="calendar"></wa-icon> กำหนดส่ง ${shortDate(p.targetDate)}</span>
          <span class="${p.stale ? "stale-text" : ""}"><wa-icon name="clock"></wa-icon> ${updatedLabel(p.daysSinceUpdate)}</span>
          ${p.stack.map((s) => `<wa-tag size="xs" appearance="outlined">${esc(s)}</wa-tag>`).join("")}
        </div>
      </div>
      <div class="project-progress">
        <div class="progress-head"><span class="muted">ความคืบหน้า</span><b class="big">${t.progress}%</b></div>
        ${progressBar(p, "ความคืบหน้า")}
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
          <section class="ticket-col" data-drop-status="${col.status}" aria-label="${STATUS_LABEL[col.status]}">
            <h3><span class="dot status-${col.status}"></span>${STATUS_LABEL[col.status]} <span class="muted">${list.length}</span></h3>
            <div class="ticket-list">${list.map(renderTicketCard).join("")}</div>
            ${
              col.status === "queued"
                ? `<form class="inline-add" data-add-ticket>
                     <wa-input name="title" size="s" class="sr-label dashed" label="เพิ่ม Ticket" placeholder="＋ เพิ่ม Ticket แล้วกด Enter" autocomplete="off"></wa-input>
                   </form>
                   ${drafts.length ? `<div class="draft-list"><div class="draft-text small">Draft รอตรวจ ${drafts.length}</div>${drafts.map((t) => `<div class="draft-item">${renderTicketCard(t)}${draftApproveButton(t)}</div>`).join("")}</div>` : ""}`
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
    <article class="ticket-card ${waiting ? "is-blocked" : ""} ${t.ref === ticketRoute() ? "is-active" : ""}" draggable="true" data-ref="${esc(t.ref)}" tabindex="0" role="button" aria-label="${esc(`${t.ref} ${t.title}`)}">
      ${t.status === "unclear" || t.status === "draft" ? pill(statusTone(t.status), STATUS_LABEL[t.status]) : ""}
      ${t.quotaStop ? pill("warning", "หยุดเพราะโควตา", { icon: "gauge" }) : ""}
      <div class="ticket-title ${t.status === "done" ? "is-done" : ""}">${esc(t.title)}</div>
      <div class="ticket-meta">
        <span class="mono"><b>${esc(t.ref)}</b></span>
        ${pill(priorityTone(t.priority), t.priority)}
        ${t.ac.length ? `<span class="muted">AC ${acDone}/${t.ac.length}</span>` : ""}
        ${waiting ? `<span class="muted" title="รอ ${esc(t.blockedBy.join(", "))}"><wa-icon name="link"></wa-icon> ${esc(t.blockedBy.join(", "))}</span>` : ""}
        <span class="spacer"></span>
        ${t.by ? `<span class="muted">${esc(t.by)}</span>` : ""}
      </div>
      ${t.pr ? `<div class="ticket-meta">${prPill(t.pr)}</div>` : ""}
      ${t.status === "in-progress" ? stepBar(t) : ""}
      ${t.run && (t.status === "in-progress" || t.status === "queued") ? runStatus({ ...t, run: { ...t.run, note: "" } }) : ""}
    </article>`;
}

function renderSide(p: Project, tickets: Ticket[]) {
  const phaseIdx = PHASES.indexOf(p.phase);
  const running = tickets.filter((t) => t.status === "in-progress");
  const inReview = tickets.filter((t) => t.status === "in-review");
  const merged = tickets.filter((t) => t.pr?.state === "MERGED").length;
  return `
    ${renderProjectTodos(p.code)}
    ${
      p.blocker
        ? `<wa-callout variant="danger" class="side-box side-error">
             <h3>ติดปัญหา</h3>
             <div>${esc(p.blocker)}</div>
             <wa-button size="s" appearance="outlined" data-clear-blocker><wa-icon slot="start" name="check"></wa-icon>แก้แล้ว</wa-button>
           </wa-callout>`
        : ""
    }
    <section class="side-box">
      <wa-textarea class="side-label" label="ขั้นถัดไป" size="s" rows="2" resize="auto" appearance="filled" data-next-focus
        hint="Agent อ่านค่านี้ตอนเริ่มงาน" value="${esc(p.nextFocus)}"></wa-textarea>
    </section>
    <section class="side-box">
      <h3>Milestones</h3>
      ${PHASES.map((ph, i) => {
        const done = i < phaseIdx;
        const current = i === phaseIdx;
        return `<wa-button appearance="plain" size="s" class="milestone ${done ? "is-done" : ""} ${current ? "is-current" : ""}" data-set-phase="${esc(ph)}" ${current ? 'aria-current="step"' : ""}>
                  <span class="box" slot="start" aria-hidden="true">${done ? '<wa-icon name="check"></wa-icon>' : ""}</span>${esc(ph)}
                </wa-button>`;
      }).join("")}
    </section>
    <section class="side-box">
      <h3>Git</h3>
      <dl class="git">
        <dt>Repo</dt><dd>${p.links.repo ? `<code>${esc(p.links.repo)}</code>` : "—"}</dd>
        <dt>กำลังทำ</dt><dd>${running.length ? running.map(gitWork).join("") : "—"}</dd>
        <dt>รอรีวิว PR</dt><dd>${inReview.length ? inReview.map(gitWork).join("") : "0"}</dd>
        <dt>Merged</dt><dd>${merged}</dd>
        <dt title="เครื่องที่ปุ่ม “รัน” ส่งงานของระบบนี้ไปได้">รันได้ที่</dt><dd>${renderRunTargets(p)}</dd>
      </dl>
      <wa-input class="side-label" label="path ของ repo ในเครื่อง server" size="s" data-repo-path value="${esc(p.repoPath)}"
        placeholder="~/Sites/inv-pos" hint="เครื่องอื่นตั้งที่เครื่องนั้นด้วย devboard runner repo add ${esc(p.code)} &lt;path&gt;" autocomplete="off" spellcheck="false"></wa-input>
    </section>`;
}

/** One Ticket's branch, worktree and PR in the Git box. */
function gitWork(t: Ticket): string {
  return `<div class="git-work">
    <div class="git-work-head"><span class="mono"><b>${esc(t.ref)}</b></span>${prPill(t.pr)}</div>
    ${t.branch ? `<div><code>${esc(t.branch)}</code></div>` : ""}
    ${t.worktree ? `<div class="muted small">${esc(t.worktree)}</div>` : ""}
  </div>`;
}

function statusTone(s: TicketStatus): Tone {
  if (s === "done") return "success";
  if (s === "unclear") return "warning";
  if (s === "draft") return "draft";
  if (s === "queued") return "neutral";
  return "brand";
}

function priorityTone(p: string): Tone {
  return p === "P1" ? "danger" : p === "P2" ? "warning" : "neutral";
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
    toast(message, "success");
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), "danger");
  }
  render();
  await loadProjectPage(page.code);
}

async function patchTicket(ref: string, patch: Record<string, unknown>, message?: string) {
  try {
    await api<{ ticket: Ticket }>(`/api/tickets/${encodeURIComponent(ref)}`, { method: "PATCH", body: patch });
    if (message) toast(message, "success");
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), "danger");
  }
  // Re-read so progress, Blocked by and the header stay in step with the server.
  if (state.page) await loadProjectPage(state.page.code);
}

const mainView = $("mainView");

mainView.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  const card = target.closest<HTMLElement>(".project-card");
  if (card && !target.closest("a, button, wa-button")) {
    location.hash = projectHref(card.dataset.code!);
    return;
  }
  const ticket = target.closest<HTMLElement>(".ticket-card");
  if (ticket) return openTicket(ticket.dataset.ref!);
  const phase = target.closest<HTMLElement>("[data-set-phase]");
  if (phase) return void patchProject({ phase: phase.dataset.setPhase as Phase }, `เปลี่ยนเฟสเป็น ${phase.dataset.setPhase}`);
  if (target.closest("[data-clear-blocker]")) {
    const health = state.page?.project?.health === "Blocked" ? { health: "On Track" as Health } : {};
    return void patchProject({ blocker: "", ...health }, "เคลียร์ Blocker แล้ว");
  }
});

mainView.addEventListener("wa-tab-show", (e) => {
  const name = (e as CustomEvent<{ name: string }>).detail.name as ProjectTab;
  if (state.page && state.page.tab !== name) state.page.tab = name;
});

mainView.addEventListener("keydown", (e) => {
  const ticket = (e.target as HTMLElement).closest<HTMLElement>(".ticket-card");
  if (ticket && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    openTicket(ticket.dataset.ref!);
  }
});

mainView.addEventListener("change", (e) => {
  const el = e.target as HTMLElement & { value: string };
  const field = el.dataset.projectField;
  const value = field ? fromOptionValue(el.value) : "";
  if (field === "phase") patchProject({ phase: value as Phase }, `เปลี่ยนเฟสเป็น ${value}`);
  if (field === "health") patchProject({ health: value as Health }, `เปลี่ยนสุขภาพงานเป็น ${value}`);
  if (el.matches("[data-repo-path]")) {
    const repoPath = el.value.trim();
    if (repoPath !== state.page?.project?.repoPath) patchProject({ repoPath }, repoPath ? "บันทึก path ของ repo แล้ว" : "ล้าง path ของ repo แล้ว");
  }
  if (el.matches("[data-next-focus]")) {
    const next = el.value.trim();
    if (next !== state.page?.project?.nextFocus) patchProject({ nextFocus: next }, "บันทึกขั้นถัดไปแล้ว");
  }
});

mainView.addEventListener("submit", async (e) => {
  const note = (e.target as HTMLElement).closest<HTMLFormElement>("[data-add-note]");
  if (note && state.page) {
    e.preventDefault();
    const text = inputValue(note);
    if (!text) return;
    const code = state.page.code;
    try {
      await api("/api/activity", { method: "POST", body: { project: code, text } });
    } catch (err) {
      return toast(err instanceof Error ? err.message : String(err), "danger");
    }
    await loadProjectPage(code);
    focusLater("[data-add-note] wa-input");
    return;
  }
  const form = (e.target as HTMLElement).closest<HTMLFormElement>("[data-add-ticket]");
  if (!form || !state.page) return;
  e.preventDefault();
  const title = inputValue(form);
  if (!title) return;
  const code = state.page.code;
  try {
    // A Ticket added by hand goes straight into the queue.
    const { ticket } = await api<{ ticket: Ticket }>(`/api/projects/${encodeURIComponent(code)}/tickets`, {
      method: "POST",
      body: { title, status: "queued" },
    });
    toast(`เพิ่ม ${ticket.ref} เข้าคิวแล้ว`, "success");
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), "danger");
    return;
  }
  await loadProjectPage(code);
  focusLater("[data-add-ticket] wa-input");
});

function inputValue(form: HTMLElement) {
  return (form.querySelector("wa-input") as unknown as { value: string }).value.trim();
}

/** Focus a kit control in freshly rendered HTML once it has upgraded. */
function focusLater(selector: string, root: ParentNode = mainView) {
  requestAnimationFrame(() => root.querySelector<HTMLElement>(selector)?.focus());
}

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
  // ต้องทำ → กำลังทำ is "หยิบ Ticket นี้": same rules (not while blocked) and the /pick-task command to copy.
  if (ticket.status === "queued" && status === "in-progress") {
    if (ticket.blocked) return toast(`${ref} ยังถูกบล็อก — รอ ${ticket.blockedBy.join(", ")} เสร็จก่อน`, "warning");
    void pickTicket(ref);
    return;
  }
  ticket.status = status; // optimistic; patchTicket re-reads from the server
  render();
  patchTicket(ref, { status }, `ย้าย ${ref} → ${STATUS_LABEL[status]}`);
});

/* ===== หน้า Ticket (#/p/<code>/<ref>) ===== */

function openTicket(ref: string) {
  if (!state.page) return;
  const hash = ticketHref(state.page.code, ref);
  // Switching between Tickets replaces the entry, so Back (and ✕) still lands on the ระบบ page.
  if (ticketRoute()) location.replace(hash);
  else location.hash = hash;
}

/** The Ticket on the page being shown, if any. */
function shownTicket(): Ticket | undefined {
  const ref = ticketRoute();
  return ref ? state.page?.tickets.find((x) => x.ref === ref) : undefined;
}

/** Which tab of the Ticket panel is open; kept while the page re-renders and across Tickets. */
let ticketTab = "ac";

type Drawer = HTMLElement & { open: boolean };
/** `#/p/<code>/<ref>`: the ระบบ page stays underneath, the Ticket opens in a drawer on the right. */
const ticketDrawer = $<Drawer>("ticketDrawer");

/** Fill the drawer for the Ticket in the route, or close it when there is none. */
function renderTicketDrawer() {
  const code = projectRoute();
  const ref = ticketRoute();
  if (!code || !ref) {
    ticketDrawer.open = false;
    return;
  }
  ticketDrawer.setAttribute("label", ref);
  ticketDrawer.innerHTML = ticketDrawerContent(code, ref);
  ticketDrawer.open = true;
}

function ticketDrawerContent(code: string, ref: string): string {
  const page = state.page;
  if (!page || page.code !== code || (!page.project && !page.error)) {
    return `<div class="empty"><wa-spinner aria-hidden="true"></wa-spinner><p class="muted">กำลังโหลด ${esc(ref)}…</p></div>`;
  }
  if (!page.project) {
    return `<div class="empty"><h2>เปิดระบบ ${esc(code)} ไม่ได้</h2><p class="muted">${esc(page.error ?? "")}</p></div>`;
  }
  const t = page.tickets.find((x) => x.ref === ref);
  if (t) detailMode ??= t.detail ? "view" : "edit"; // read what is written; write straight away when empty
  return t ? renderTicketPanel(page.project, t) : renderTicketMissing(page.project, ref);
}

function panelBar(p: Project, crumb: string, link = ""): string {
  return `
    <div class="tp-bar">
      <nav class="tp-crumb small" aria-label="ตำแหน่ง"><a href="${projectHref(p.code)}">${esc(p.name)}</a><span aria-hidden="true">/</span>${crumb}</nav>
      ${link}
      <wa-button size="s" appearance="plain" class="tp-close" data-close-ticket><wa-icon name="xmark" label="ปิด Ticket (Esc)"></wa-icon></wa-button>
    </div>`;
}

function renderTicketMissing(p: Project, ref: string): string {
  return `${panelBar(p, `<span class="mono">${esc(ref)}</span>`)}
    <div class="empty"><h2>ไม่พบ Ticket ${esc(ref)}</h2><p class="muted">อาจไม่ได้อยู่ในระบบ ${esc(p.code)} — ปิดแล้วเลือก Ticket อื่นจากบอร์ด</p></div>`;
}

/** One property row: icon · label · value, like a document's properties. */
function propRow(icon: string, label: string, value: string): string {
  return `<div class="tp-prop"><dt><wa-icon name="${icon}" aria-hidden="true"></wa-icon>${label}</dt><dd>${value}</dd></div>`;
}

function renderTicketPanel(p: Project, t: Ticket): string {
  const acDone = t.ac.filter((a) => a.done).length;
  const link = `<wa-copy-button value="${esc(`${location.origin}${location.pathname}${ticketHref(t.project, t.ref)}`)}" copy-label="คัดลอกลิงก์ Ticket" success-label="คัดลอกลิงก์แล้ว"></wa-copy-button>`;
  const props = [
    propRow("circle-dot", "สถานะ", `<wa-select size="s" class="tp-control sr-label" label="สถานะ (เปลี่ยนเอง)" data-tfield="status" value="${optionValue(t.status)}">
        ${options(TICKET_STATUSES, (s) => `${STATUS_LABEL[s as TicketStatus]} · ${s}`)}
      </wa-select>`),
    propRow("flag", "Priority", `<wa-select size="s" class="tp-control sr-label" label="Priority" data-tfield="priority" value="${optionValue(t.priority)}">${options(PRIORITIES)}</wa-select>`),
    propRow("user", "ผู้ทำ", `<wa-input size="s" class="tp-control sr-label" label="ผู้ทำ" data-tfield="by" value="${esc(t.by)}" placeholder="ยังไม่มี — เช่น claude-code"></wa-input>`),
    propRow("pencil", "ผู้วางแผน", `<span class="tp-static">${esc(t.plannedBy === "owner" ? "คุณ" : t.plannedBy)}</span>`),
    propRow("link", "Blocked by", `<wa-input size="s" class="tp-control code-input sr-label" label="Blocked by (ref คั่นด้วยจุลภาค)" data-tfield="blockedBy" value="${esc(t.blockedBy.join(", "))}" placeholder="ไม่มี — เช่น ${esc(t.project)}-1"></wa-input>`),
    t.pr ? propRow("git-pull-request", "PR", prPill(t.pr)) : "",
  ].join("");
  const tab = (name: string, label: string, count = "") =>
    `<wa-tab slot="nav" panel="${name}">${label}${count ? `<span class="tab-count">${count}</span>` : ""}</wa-tab>`;
  return `
    ${panelBar(p, `<span class="mono">${esc(t.ref)}</span><span aria-hidden="true">/</span><span>${STATUS_LABEL[t.status]}</span>`, link)}
    <div class="tp-body">
      <div class="tp-head">
        ${t.blocked && t.status !== "done" ? pill("warning", "ถูกบล็อก") : ""}
        <wa-textarea class="tp-title sr-label" label="ชื่อ Ticket" data-tfield="title" rows="1" resize="auto" value="${esc(t.title)}"></wa-textarea>
      </div>
      <dl class="tp-props">${props}</dl>
      ${renderRunAction(t)}
      ${renderDetail(t)}
      <wa-tab-group class="tp-tabs" active="${ticketTab}" without-scroll-controls>
        ${tab("ac", "Acceptance criteria", t.ac.length ? `${acDone}/${t.ac.length}` : "")}
        ${tab("agent", "Agent", t.sections.length ? String(t.sections.length) : "")}
        ${tab("history", "ประวัติ", String(t.history.length))}
        <wa-tab-panel name="ac">${renderAc(t, acDone)}</wa-tab-panel>
        <wa-tab-panel name="agent">${renderTicketWork(t) || '<div class="empty-sm muted">ยังไม่มี Agent ทำ Ticket นี้</div>'}</wa-tab-panel>
        <wa-tab-panel name="history">
          <ol class="history">${t.history
            .slice()
            .reverse()
            .map((h) => `<li>${h.from ? `${STATUS_LABEL[h.from]} → ` : "สร้างเป็น "}${STATUS_LABEL[h.to]} <span class="muted">· ${h.actor === "owner" ? "คุณ" : esc(h.actor)} · ${new Date(h.at).toLocaleString("th-TH")}</span></li>`)
            .join("")}</ol>
        </wa-tab-panel>
      </wa-tab-group>
    </div>`;
}

/** The AC checklist: each criterion a row, with progress like a subtask list. */
function renderAc(t: Ticket, acDone: number): string {
  const total = t.ac.length;
  return `
    <div class="ac-head">
      <span class="field-label">เกณฑ์ตรวจรับ</span>
      ${total ? `<span class="ac-progress"><wa-progress-ring value="${Math.round((acDone / total) * 100)}" label="AC เสร็จ ${acDone} จาก ${total}"></wa-progress-ring>${acDone}/${total}</span>` : ""}
    </div>
    ${total ? `<div class="ac-list">${t.ac.map((a, i) => `<wa-checkbox class="ac-row ${a.done ? "is-done" : ""}" data-ac="${i}" ${a.done ? "checked" : ""}>${esc(a.text)}</wa-checkbox>`).join("")}</div>` : ""}
    <form data-add-ac class="inline-add">
      <wa-input name="text" size="s" class="sr-label dashed" label="เพิ่ม AC" placeholder="＋ เพิ่ม AC แล้วกด Enter" autocomplete="off"></wa-input>
    </form>`;
}

/** Under the run box: what running (again) means in each status; draft and done have no run box. */
const RUN_HINT: Record<TicketStatus, string> = {
  draft: "",
  queued: "รัน = OpenCode ทำเบื้องหลังจนเปิด PR · หรือคัดลอกคำสั่งไปรันเองใน repo นี้",
  "in-progress": "session หลุด? รันอีกครั้ง หรือวางคำสั่งเพื่อทำต่อ",
  "in-review": "รันอีกครั้งเพื่อแก้ conflict / แก้ตามรีวิว",
  unclear: `ตอบที่ <a href="#/inbox">รอคุณ</a> ก่อน แล้วรันต่อ`,
  done: "",
};

/**
 * The panel's main action, under the properties: รัน (OpenCode in the background,
 * ADR-0006) as the one primary button, where the latest run stands, and the
 * command to run it yourself — /pick-task, or the run's own session once there is one.
 */
function renderRunAction(t: Ticket): string {
  if (t.status === "done") return "";
  if (t.status === "draft") return `<section class="run-action">${draftApproveButton(t)}<span class="muted small">อนุมัติเข้าคิวก่อน แล้วจึงรันได้</span></section>`;
  const waiting = t.status === "queued" && t.blocked;
  // Refs on this page that are done no longer block; refs from another ระบบ are listed as they are.
  const waitingOn = t.blockedBy.filter((r) => state.page?.tickets.find((x) => x.ref === r)?.status !== "done");
  const run = waiting
    ? `<wa-button size="l" variant="brand" class="run-button" disabled><wa-icon slot="start" name="play"></wa-icon>รัน</wa-button>`
    : runButton(t, "accent", "l");
  const canPick = t.status === "queued" && !t.blocked;
  const yourself = t.run
    ? runCommand(t)
    : `<div class="stack-sm">
        <span class="muted small">คัดลอกไปรันเองใน Claude Code / herdr tab ของ repo นี้</span>
        <div class="command-box">
          <code>/pick-task ${esc(t.ref)}</code>
          <wa-copy-button value="/pick-task ${esc(t.ref)}" copy-label="คัดลอกคำสั่ง" success-label="คัดลอกแล้ว"></wa-copy-button>
        </div>
      </div>`;
  const hint = waiting
    ? `รอ ${waitingOn.map((r) => `<a class="mono" href="${ticketHref(refProject(r), r)}">${esc(r)}</a>`).join(", ")} เสร็จก่อน`
    : RUN_HINT[t.status];
  return `
    <section class="run-action ${waiting ? "is-blocked" : ""}" aria-label="รัน Ticket นี้">
      ${runStatus(t)}
      ${run ? `<div class="run-main">${run}${canPick ? `<wa-button size="s" appearance="plain" data-pick="${esc(t.ref)}" title="ย้ายเป็นกำลังทำ แล้วคัดลอกคำสั่งไปรันเอง">หยิบไปรันเอง</wa-button>` : ""}</div>` : ""}
      ${
        t.quotaStop
          ? `<wa-callout variant="warning" size="small"><span class="small"><wa-icon name="gauge"></wa-icon> หยุดเพราะโควตา · ${new Date(t.quotaStop.at).toLocaleString("th-TH")}</span> ${requeueButton(t.ref)}</wa-callout>`
          : ""
      }
      ${yourself}
      ${hint ? `<span class="muted small run-hint">${hint}</span>` : ""}
    </section>`;
}

/* ----- รายละเอียด (markdown) + รูปแนบ (ticket 16) ----- */

/** Edit the markdown or see it rendered; kept while the page re-renders, reset (null) when another Ticket opens. */
let detailMode: "edit" | "view" | null = null;

/** What the file picker offers; the board checks each file again. */
const PICKER_ACCEPT = "image/png,image/jpeg,image/gif,image/webp,.md,.markdown,.html,.htm,text/markdown,text/html";

/** Text files by extension (the board decides the same way). */
const TEXT_TYPE: Record<string, string> = { md: "text/markdown", markdown: "text/markdown", html: "text/html", htm: "text/html" };

function renderDetail(t: Ticket): string {
  const body =
    detailMode === "edit"
      ? `<wa-textarea class="sr-label detail-input" label="รายละเอียด" data-tfield="detail" rows="6" resize="auto"
           placeholder="เขียนเป็น markdown ได้ · วางหรือลากรูป / ไฟล์ .md .html มาวางที่นี่" value="${esc(t.detail)}"></wa-textarea>`
      : t.detail
        ? `<div class="markdown-body" data-detail-view>${renderMarkdown(t.detail, t.attachments.map((a) => a.url))}</div>`
        : `<div class="markdown-body is-empty muted" data-detail-view>ยังไม่มีรายละเอียด — กด แก้ไข เพื่อเขียน</div>`;
  return `
    <div class="field detail-field" data-detail-drop>
      <div class="detail-head">
        <span class="field-label tp-label"><wa-icon name="align-left" aria-hidden="true"></wa-icon>รายละเอียด</span>
        <wa-radio-group size="s" orientation="horizontal" class="sr-label" label="โหมดรายละเอียด" data-detail-mode value="${detailMode}">
          <wa-radio appearance="button" value="edit">แก้ไข</wa-radio>
          <wa-radio appearance="button" value="view">ดูผล</wa-radio>
        </wa-radio-group>
      </div>
      ${body}
      ${renderAttachments(t)}
    </div>`;
}

const isImage = (a: TicketAttachment) => isImageType(a.mime);

function attachmentMeta(a: TicketAttachment): string {
  return `<span class="muted"><wa-format-bytes value="${a.size}"></wa-format-bytes> · ${a.by === "owner" ? "คุณ" : esc(a.by)}</span>`;
}

function removeButton(a: TicketAttachment): string {
  return `<wa-button size="xs" appearance="plain" class="attach-remove" data-remove-attachment="${a.id}" data-name="${esc(a.filename)}">
      <wa-icon name="xmark" label="ลบ ${esc(a.filename)}"></wa-icon>
    </wa-button>`;
}

function renderAttachments(t: Ticket): string {
  const images = t.attachments.filter(isImage);
  const files = t.attachments.filter((a) => !isImage(a));
  const imageItems = images
    .map(
      (a) => `
        <figure class="attach-item">
          <wa-lightbox-item src="${esc(a.url)}" caption="${esc(a.filename)}">
            <img src="${esc(a.url)}" alt="${esc(a.filename)}" loading="lazy">
          </wa-lightbox-item>
          <figcaption class="small">
            <span class="attach-name" title="${esc(a.filename)}">${esc(a.filename)}</span>
            ${attachmentMeta(a)}
          </figcaption>
          ${removeButton(a)}
        </figure>`,
    )
    .join("");
  const fileItems = files
    .map(
      (a) => `
        <li class="attach-file">
          <wa-button size="s" appearance="outlined" class="attach-open" data-open-attachment="${a.id}">
            <span slot="start" class="attach-kind">${a.mime === "text/html" ? "HTML" : "MD"}</span>
            <span class="attach-name" title="${esc(a.filename)}">${esc(a.filename)}</span>
          </wa-button>
          <span class="small">${attachmentMeta(a)}</span>
          ${removeButton(a)}
        </li>`,
    )
    .join("");
  return `
    <div class="attach-row">
      <div class="attach-head">
        <span class="field-label tp-label"><wa-icon name="paperclip" aria-hidden="true"></wa-icon>ไฟล์แนบ${t.attachments.length ? ` (${t.attachments.length})` : ""}</span>
        <span class="muted small">รูป PNG / JPEG / GIF / WebP หรือ .md / .html ไม่เกิน 10 MB · วางหรือลากมาวางได้</span>
      </div>
      <div class="attach-tiles">
        ${images.length ? `<wa-lightbox class="attach-grid" label="รูปแนบของ ${esc(t.ref)}">${imageItems}</wa-lightbox>` : ""}
        ${files.length ? `<ul class="attach-files">${fileItems}</ul>` : ""}
        <wa-button appearance="outlined" class="attach-add" data-attach-pick><wa-icon name="plus" label="แนบไฟล์"></wa-icon></wa-button>
      </div>
      <input type="file" accept="${PICKER_ACCEPT}" multiple hidden data-attach-input>
    </div>`;
}

type DetailTextarea = HTMLElement & {
  value: string;
  input: HTMLTextAreaElement;
  setRangeText(text: string, start?: number, end?: number, mode?: "end"): void;
};

/**
 * The content-type to send a file with, or null when the board will not take it.
 * .md / .html go by extension (browsers often leave their type empty or plain);
 * an image with an empty type is sent as image/* and the board reads its bytes.
 */
function uploadType(file: File): string | null {
  const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? "";
  if (TEXT_TYPE[ext]) return TEXT_TYPE[ext]!;
  if (file.type.startsWith("image/")) return file.type;
  return file.type ? null : "image/*";
}

/** Upload each file; returns the markdown that shows (image) or links (file) them, in order. */
async function uploadFiles(ref: string, files: File[]): Promise<string[]> {
  const out: string[] = [];
  for (const file of files) {
    const type = uploadType(file);
    if (!type) {
      toast(`${file.name || "ไฟล์นี้"}: แนบได้เฉพาะรูป หรือไฟล์ .md / .html`, "warning");
      continue;
    }
    try {
      const { attachment } = await api<{ attachment: TicketAttachment }>(
        `/api/tickets/${encodeURIComponent(ref)}/attachments?name=${encodeURIComponent(file.name)}`,
        { file: new Blob([file], { type }) },
      );
      out.push(isImage(attachment) ? imageMarkdown(attachment.filename, attachment.url) : linkMarkdown(attachment.filename, attachment.url));
    } catch (err) {
      toast(`แนบ ${file.name} ไม่สำเร็จ: ${err instanceof Error ? err.message : String(err)}`, "danger");
    }
  }
  return out;
}

/**
 * Attach files and put them in the detail: at the cursor while editing,
 * otherwise on new lines at the end. Saves the detail in the same step.
 */
async function attachFiles(files: File[]) {
  const t = shownTicket();
  if (!t || !files.length) return;
  const findArea = () => ticketDrawer.querySelector<DetailTextarea>("wa-textarea[data-tfield='detail']");
  // Remember the cursor now: focus may move, and the page may re-render, while uploading.
  const before = findArea();
  const start = before?.input?.selectionStart ?? null;
  const end = before?.input?.selectionEnd ?? null;
  const added = await uploadFiles(t.ref, files);
  if (!added.length) return;
  const block = added.join("\n");
  const area = findArea();
  let detail: string;
  if (area && start !== null && end !== null) {
    const at = Math.min(start, area.value.length);
    const head = area.value.slice(0, at);
    const text = `${head && !head.endsWith("\n") ? "\n" : ""}${block}\n`;
    area.setRangeText(text, at, Math.min(Math.max(end, at), area.value.length), "end");
    detail = area.value;
  } else {
    const current = area?.value ?? t.detail;
    detail = current ? `${current.replace(/\s+$/, "")}\n\n${block}` : block;
  }
  t.detail = detail;
  await patchTicket(t.ref, { detail }, added.length > 1 ? `แนบ ${added.length} ไฟล์แล้ว` : "แนบไฟล์แล้ว");
}

/** Policy for an attached HTML preview: inline styles and data: images only, nothing fetched. */
const PREVIEW_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:";

/**
 * An attached HTML file made safe to preview in `<iframe sandbox>` (no script,
 * opaque origin). CSP stops every fetch but not navigation, so links, form
 * targets, `<base>` and meta refresh are removed too. DOMParser builds an inert
 * document: nothing in it runs or loads while we edit it.
 */
function previewDocument(source: string): string {
  const doc = new DOMParser().parseFromString(source, "text/html");
  doc.querySelectorAll("base, meta[http-equiv]").forEach((el) => el.remove());
  doc.querySelectorAll("[href], [action], [formaction], [target]").forEach((el) => {
    for (const attr of ["href", "action", "formaction", "target"]) el.removeAttribute(attr);
  });
  const meta = doc.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = PREVIEW_CSP;
  doc.head.prepend(meta);
  // Keep the file's own doctype so it does not render in quirks mode.
  const doctype = doc.doctype ? `<!DOCTYPE ${doc.doctype.name}>` : "";
  return doctype + doc.documentElement.outerHTML;
}

/**
 * Show an attached .md (rendered like the detail) or .html (a sandboxed,
 * inert preview) in a kit dialog, with a download button.
 */
async function openTextAttachment(a: TicketAttachment, ticket: Ticket) {
  let text: string;
  try {
    text = await apiText(a.url);
  } catch (err) {
    return toast(`เปิด ${a.filename} ไม่ได้: ${err instanceof Error ? err.message : String(err)}`, "danger");
  }
  const dialog = document.createElement("wa-dialog") as HTMLElement & { open: boolean };
  dialog.setAttribute("label", a.filename);
  dialog.setAttribute("light-dismiss", "");
  dialog.classList.add("file-viewer");
  const html = a.mime === "text/html";
  dialog.innerHTML = `
    ${
      html
        ? `<p class="muted small">พรีวิวแบบปิด script — ลิงก์และฟอร์มในไฟล์ถูกปิด และไม่โหลดอะไรจากนอกเครื่อง</p>
           <iframe class="file-frame" sandbox title="${esc(a.filename)}"></iframe>`
        : `<div class="markdown-body">${renderMarkdown(text, ticket.attachments.map((x) => x.url))}</div>`
    }
    <wa-button slot="footer" appearance="outlined" href="${esc(a.url)}" download="${esc(a.filename)}">ดาวน์โหลด</wa-button>
    <wa-button slot="footer" variant="brand" data-dialog="close">ปิด</wa-button>`;
  // Set as a property: no attribute escaping to get wrong.
  if (html) dialog.querySelector("iframe")!.srcdoc = previewDocument(text);
  // Links and pictures inside a rendered .md open in the board's viewers, like the detail's.
  dialog.addEventListener("click", (e) => {
    const inline = (e.target as HTMLElement).closest<HTMLElement>("img[data-md-image], a[data-md-attachment]");
    if (!inline) return;
    e.preventDefault();
    openAttachment(inline.getAttribute("src") ?? inline.getAttribute("href") ?? "");
  });
  document.body.append(dialog);
  dialog.addEventListener("wa-after-hide", (e) => e.target === dialog && dialog.remove());
  requestAnimationFrame(() => (dialog.open = true));
}

// Paste anywhere on a Ticket page (not into another dialog) attaches to that Ticket.
document.addEventListener("paste", (e) => {
  if (!ticketRoute() || overlayOpen()) return;
  const files = [...(e.clipboardData?.files ?? [])];
  if (!files.length) return;
  e.preventDefault();
  void attachFiles(files);
});

ticketDrawer.addEventListener("dragover", (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault(); // otherwise the browser opens the dropped file
  e.dataTransfer.dropEffect = "copy";
  (e.target as HTMLElement).closest("[data-detail-drop]")?.classList.add("drag-over");
});

ticketDrawer.addEventListener("dragleave", (e) => {
  const zone = (e.target as HTMLElement).closest("[data-detail-drop]");
  if (zone && !zone.contains(e.relatedTarget as Node)) zone.classList.remove("drag-over");
});

ticketDrawer.addEventListener("drop", (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  ticketDrawer.querySelectorAll(".drag-over").forEach((el) => el.classList.remove("drag-over"));
  void attachFiles([...e.dataTransfer.files]);
});

/** Open an attachment inside the board: images in the lightbox, .md / .html in the file viewer. */
function openAttachment(url: string) {
  const t = shownTicket();
  const a = t?.attachments.find((x) => x.url === url);
  if (!t || !a) return;
  if (!isImage(a)) return void openTextAttachment(a, t);
  const box = ticketDrawer.querySelector<HTMLElement & { index: number; open: boolean }>("wa-lightbox");
  const items = [...ticketDrawer.querySelectorAll<HTMLElement>("wa-lightbox-item")];
  const i = items.findIndex((item) => item.getAttribute("src") === url);
  if (box && i !== -1) {
    box.index = i;
    box.open = true;
  }
}

ticketDrawer.addEventListener("click", async (e) => {
  const openRef = ticketRoute();
  if (!openRef) return;
  const target = e.target as HTMLElement;
  if (target.closest("[data-close-ticket]")) return closeTicket();
  if (target.closest("[data-attach-pick]")) {
    ticketDrawer.querySelector<HTMLInputElement>("[data-attach-input]")?.click();
    return;
  }
  // A picture or a file link in the rendered detail opens the same viewer as the row below it.
  const inline = target.closest<HTMLElement>("img[data-md-image], a[data-md-attachment]");
  if (inline) {
    e.preventDefault();
    return openAttachment(inline.getAttribute("src") ?? inline.getAttribute("href") ?? "");
  }
  const open = target.closest<HTMLElement>("[data-open-attachment]");
  if (open) return openAttachment(`/api/attachments/${open.dataset.openAttachment}`);
  const remove = target.closest<HTMLElement>("[data-remove-attachment]");
  if (remove) {
    const name = remove.dataset.name ?? "";
    if ((await ask(`ลบ "${name}" จาก ${openRef}? ในรายละเอียดจะขึ้นว่าถูกลบแล้ว`, { confirmLabel: "ลบไฟล์", danger: true })) === null) return;
    try {
      await api(`/api/attachments/${encodeURIComponent(remove.dataset.removeAttachment!)}`, { method: "DELETE" });
      toast(`ลบ ${name} แล้ว`, "success");
    } catch (err) {
      toast(err instanceof Error ? err.message : String(err), "danger");
    }
    if (state.page) await loadProjectPage(state.page.code);
  }
});

/** pick-task's side of a Ticket (the panel's Agent tab): step, branch / worktree / tab / model, PR, write-back; "" when none. A quota stop shows in the run box. */
function renderTicketWork(t: Ticket): string {
  const rows = (
    [
      ["Branch", t.branch],
      ["Worktree", t.worktree],
      ["herdr tab", t.tab],
      ["บัญชี / โมเดล", t.model],
    ] as const
  ).filter(([, v]) => v);
  const sections = renderSections(t);
  if (t.status !== "in-progress" && !rows.length && !t.pr && !sections) return "";
  return `
    <div class="work-box">
      ${t.status === "in-progress" ? stepBar(t) : ""}
      ${rows.length ? `<dl class="git">${rows.map(([k, v]) => `<dt>${k}</dt><dd><code>${esc(v)}</code></dd>`).join("")}</dl>` : ""}
      ${runCommand(t)}
      ${t.pr ? `<div>${prPill(t.pr)}</div>` : ""}
      ${sections}
    </div>`;
}

/** What pick-task wrote back under its headings, and the owner's answers, oldest first. */
function renderSections(t: Ticket): string {
  if (!t.sections.length) return "";
  return `<ol class="sections">${t.sections
    .map(
      (s) => `<li class="section-entry">
        <div class="small"><b>## ${esc(s.heading)}</b> <span class="muted">· ${s.by === "owner" ? "คุณ" : esc(s.by)} · ${new Date(s.at).toLocaleString("th-TH")}</span></div>
        <div class="section-body small">${esc(s.body)}</div>
      </li>`,
    )
    .join("")}</ol>`;
}

ticketDrawer.addEventListener("change", (e) => {
  const el = e.target as HTMLElement & { value: string; checked: boolean };
  const t = shownTicket();
  if (!t) return;
  if (el.matches("[data-attach-input]")) {
    const input = el as unknown as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = "";
    return void attachFiles(files);
  }
  if (el.matches("[data-detail-mode]")) {
    // Show what is typed even if the save has not come back yet.
    const area = ticketDrawer.querySelector<DetailTextarea>("wa-textarea[data-tfield='detail']");
    if (area) t.detail = area.value.trim();
    detailMode = el.value === "edit" ? "edit" : "view";
    renderTicketDrawer();
    if (detailMode === "edit") focusLater("wa-textarea[data-tfield='detail']", ticketDrawer);
    return;
  }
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
  // The title is a growing textarea; it stays one line.
  const value = field === "status" || field === "priority" ? fromOptionValue(el.value) : field === "title" ? el.value.replace(/\s*\n\s*/g, " ").trim() : el.value;
  if (field === "status") return void setTicketStatus(t.ref, value as TicketStatus);
  patchTicket(t.ref, { [field]: value });
});

ticketDrawer.addEventListener("submit", (e) => {
  const form = (e.target as HTMLElement).closest<HTMLFormElement>("[data-add-ac]");
  const t = shownTicket();
  if (!form || !t) return;
  e.preventDefault();
  const text = inputValue(form);
  if (text) patchTicket(t.ref, { ac: [...t.ac, { text, done: false }] }).then(() => focusLater("[data-add-ac] wa-input", ticketDrawer));
});

/** A kit dialog or the lightbox is open over the page. */
function overlayOpen(): boolean {
  return [...document.querySelectorAll<HTMLElement & { open?: boolean }>("wa-dialog, wa-lightbox")].some((el) => el.open);
}

/** Close the panel: back to the ระบบ page, through history when that is where the owner came from. */
function closeTicket() {
  if (!state.page) return;
  if (cameFromBoard) history.back();
  else location.hash = projectHref(state.page.code);
}

// Esc or a click on the backdrop closes the drawer: follow it with the route.
ticketDrawer.addEventListener("wa-after-hide", (e) => {
  if (e.target === ticketDrawer && ticketRoute()) closeTicket();
});

ticketDrawer.addEventListener("wa-tab-show", (e) => {
  if ((e.target as HTMLElement).classList.contains("tp-tabs")) ticketTab = (e as CustomEvent<{ name: string }>).detail.name;
});

ticketDrawer.addEventListener("keydown", (e) => {
  // Enter in the Ticket title saves it (the textarea only grows to fit).
  const title = (e.target as HTMLElement).closest?.<HTMLElement>(".tp-title");
  if (e.key === "Enter" && title) {
    e.preventDefault();
    title.blur();
  }
});

/** Set a Ticket's status by hand; ต้องทำ → กำลังทำ is "หยิบ Ticket นี้", as on the board. */
function setTicketStatus(ref: string, status: TicketStatus) {
  const ticket = state.page?.tickets.find((t) => t.ref === ref);
  if (!ticket || ticket.status === status) return;
  if (ticket.status === "queued" && status === "in-progress") {
    if (ticket.blocked) return toast(`${ref} ยังถูกบล็อก — รอ ${ticket.blockedBy.join(", ")} เสร็จก่อน`, "warning");
    return void pickTicket(ref);
  }
  void patchTicket(ref, { status }, `${ref} → ${STATUS_LABEL[status]}`);
}

/* ===== Add ระบบ ===== */

type Dialog = HTMLElement & { open: boolean };
type FormControl = HTMLElement & { value: string; focus(): void };
const dialog = $<Dialog>("addDialog");
const form = $<HTMLFormElement>("addForm");
const formError = $("addError");

$("phaseSelect").innerHTML = options(PHASES);
$("healthSelect").innerHTML = options(HEALTHS);

function openAdd() {
  form.reset();
  (form.querySelector('[name="phase"]') as FormControl).value = optionValue(PHASES[0]);
  (form.querySelector('[name="health"]') as FormControl).value = optionValue(HEALTHS[0]);
  formError.hidden = true;
  dialog.open = true;
}

$("openAddBtn").addEventListener("click", openAdd);
document.addEventListener("click", (e) => {
  if ((e.target as HTMLElement).closest("[data-open-add]")) openAdd();
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!form.reportValidity()) return;
  const text = (k: string) => ((form.querySelector(`[name="${k}"]`) as FormControl).value ?? "").trim();
  const submit = dialog.querySelector<HTMLElement & { loading: boolean }>('[type="submit"]')!;
  submit.loading = true;
  try {
    const { project } = await api<{ project: Project }>("/api/projects", {
      method: "POST",
      body: {
        code: text("code").toUpperCase(),
        name: text("name"),
        category: text("category"),
        phase: fromOptionValue(text("phase")),
        health: fromOptionValue(text("health")),
        nextFocus: text("nextFocus"),
        blocker: text("blocker"),
        stack: text("stack").split(",").map((s) => s.trim()).filter(Boolean),
        targetDate: text("targetDate") || null,
      },
    });
    state.projects.push(project);
    dialog.open = false;
    if (currentView().id !== "overview" || projectRoute()) location.hash = "#/overview";
    render();
    toast(`เพิ่ม ${project.code} เข้าบอร์ดแล้ว`, "success");
  } catch (err) {
    formError.textContent = err instanceof Error ? err.message : String(err);
    formError.hidden = false;
  } finally {
    submit.loading = false;
  }
});

/* ===== Theme ===== */

$("themeBtn").addEventListener("click", toggleTheme);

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
const liveRender = createRenderGuard(() => $("mainView"), renderPage);
/** Same for the open Ticket's drawer: wait until focus leaves its fields. */
const liveRenderTicket = createRenderGuard(() => ticketDrawer, renderTicketDrawer);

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
  const variant = online ? "success" : "warning";
  el.setAttribute("variant", variant);
  el.title = online ? "อัปเดตสด" : "ขาดการเชื่อมต่อ — กำลังเชื่อมต่อใหม่";
  el.lastElementChild!.textContent = online ? "สด" : "กำลังเชื่อมต่อใหม่…";
}

initOverview({
  render,
  toast,
  projects: () => state.projects,
  loadError: () => state.loadError,
  card: renderProjectCard,
  banner: () => renderPlanBars(),
  attention: attentionItems,
  inbox: inboxSummary,
  reload() {
    load(true);
    resyncInbox();
  },
});
initAttention({
  render,
  toast,
  attention: attentionItems,
  projects: () => state.projects,
  loadError: () => state.loadError,
  openTodos,
  reload() {
    load(true);
    resyncInbox();
  },
});
onRoute();
initAgents({ render, liveRender, toast, projects: () => state.projects, currentViewId: routeView });
initMachines({ render, liveRender, toast, currentViewId: routeView });
initInbox({ render, liveRender, toast, projects: () => state.projects });
initQueue({
  render,
  liveRender,
  picked: (ticket) => {
    if (state.page?.code === ticket.project) loadProjectPage(ticket.project);
  },
});
initPlans({ liveRender });
initNotes({
  render,
  liveRender,
  toast,
  projects: () => state.projects,
  here: () => ({ project: projectRoute(), ticket: ticketRoute() }),
});
connectLive({
  change(change) {
    if (change.toast) toast(change.toast);
    if (change.type.startsWith("project.") && change.data) {
      applyProjectChange(change.data as Project);
      if (!state.page) liveRender();
    }
    if (state.page && change.project === state.page.code) refetchPageSoon(state.page.code);
    onAgentChange(change);
    onMachineChange(change);
    onInboxChange(change);
    onQueueChange(change);
    onPlanChange(change);
    onNoteChange(change);
  },
  resync() {
    if (state.page) loadProjectPage(state.page.code, true);
    load(true);
    resyncAgents();
    resyncMachines();
    resyncInbox();
    resyncQueue();
    resyncPlans();
    resyncNotes();
  },
  status: setLive,
});
