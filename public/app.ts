import {
  HEALTHS,
  PHASES,
  type Health,
  type Phase,
  type Project,
  type Ticket,
  type TicketStatus,
  type TicketSummary,
} from "../src/core/domain.ts";
import type { ActivityEntry } from "../src/core/agent-domain.ts";
import { agentViews, initAgents, onAgentChange, projectAgents, renderActivityEntry, renderProjectAgents, resyncAgents } from "./agents.ts";
import { connectLive, createRenderGuard } from "./live.ts";
import { initMachines, onMachineChange, renderRunTargets, resyncMachines } from "./machines.ts";
import {
  attentionItems,
  blockingTodo,
  inboxChip,
  inboxSummary,
  inboxViews,
  initInbox,
  onInboxChange,
  renderProjectTodos,
  resyncInbox,
} from "./inbox.ts";
import { initNotes, liftButton, notesViews, onNoteChange, projectNotes, renderProjectNotes, resyncNotes } from "./notes.ts";
import { initOverview, overviewViews } from "./overview.ts";
import { MENUS, PROJECT_MENU, menuOf, menuTarget, viewFromHash, visit, type Menu } from "./nav.ts";
import { todayViews } from "./today.ts";
import { initDrawer, markOpenCard, onDrawerChange, openTicket, openTicketRef, refreshDrawer, resyncDrawer, syncDrawer } from "./drawer.ts";
import { draftApproveButton, initPlans, onPlanChange, renderPlanBars, resyncPlans } from "./plans.ts";
import { countBadge, pill, fromOptionValue, optionValue, toast, toggleTheme } from "./kit.ts";
import { initQueue, onQueueChange, pickTicket, prPill, queueViews, resyncQueue, runStatus, stepBar } from "./queue.ts";
import { STATUS_LABEL, api, codeTag, esc, healthTone, phaseTone, priorityTone, projectHref, refProject, shortDate, statusTone, updatedLabel } from "./format.ts";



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
  overviewViews.attention,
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

/** The view the route shows; "project" on a ระบบ page. */
function routeView(): string {
  return projectRoute() ? "project" : currentView().id;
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
  syncDrawer();
}

/** Everything but the Ticket drawer: the menu (counts, sub-tabs) and the view (or ระบบ page) in mainView. */
function renderPage() {
  const code = projectRoute();
  const view = code ? null : currentView();
  const [path, query] = location.hash.split("?");
  if (view && path !== `#/${view.id}`) {
    // Keep the query: an open Ticket (ticket-route.ts) or a view's filters.
    history.replaceState(null, "", `#/${view.id}${query ? `?${query}` : ""}`);
  }
  renderNav();
  $("mainView").innerHTML = code ? renderProjectPage(code) : view!.render();
  markOpenCard();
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
            <div class="ticket-list" data-ticket-list>${list.map(renderTicketCard).join("")}</div>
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
    <article class="ticket-card ${waiting ? "is-blocked" : ""} ${t.ref === openTicketRef() ? "is-active" : ""}" draggable="true" data-ref="${esc(t.ref)}" tabindex="0" role="button" aria-label="${esc(`${t.ref} ${t.title}`)}">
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
  if (ticket) return openTicket(ticket.dataset.ref!, { from: ticket });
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
    openTicket(ticket.dataset.ref!, { from: ticket });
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
  blockingTodo,
  reload() {
    load(true);
    resyncInbox();
  },
});
initDrawer({
  changed(ticket) {
    if (state.page?.code === ticket.project) loadProjectPage(ticket.project);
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
    refreshDrawer(ticket.ref);
  },
});
initPlans({ liveRender });
initNotes({
  render,
  liveRender,
  toast,
  projects: () => state.projects,
  here: () => ({ project: projectRoute() ?? (openTicketRef() ? refProject(openTicketRef()!) : null), ticket: openTicketRef() }),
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
    onDrawerChange(change);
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
    resyncDrawer();
  },
  status: setLive,
});
