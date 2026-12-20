import {
  HEALTHS,
  PHASES,
  type Health,
  type Phase,
  type Project,
  type Ticket,
  type TicketStatus,
} from "../src/core/domain.ts";
import type { ActivityEntry } from "../src/core/agent-domain.ts";
import { agentViews, initAgents, onAgentChange, resyncAgents } from "./agents.ts";
import { connectLive, createRenderGuard } from "./live.ts";
import { initMachines, onMachineChange, resyncMachines } from "./machines.ts";
import {
  attentionItems,
  initInbox,
  onInboxChange,
  openTodos,
  resyncInbox,
} from "./inbox.ts";
import { initNotes, notesViews, onNoteChange, resyncNotes } from "./notes.ts";
import { COLUMNS, renderProjectView, showAllDone, type ProjectTab } from "./project.ts";
import { initSystems, systemsViews } from "./systems.ts";
import { attentionViews, initAttention } from "./attention.ts";
import { MENUS, PROJECT_MENU, menuOf, menuTarget, viewFromHash, visit, type Menu } from "./nav.ts";
import { initToday, onTodayChange, resyncToday, todayViews } from "./today.ts";
import { initDrawer, markOpenCard, onDrawerChange, openTicket, openTicketRef, refreshDrawer, resyncDrawer, syncDrawer } from "./drawer.ts";
import { initPile, pileViews } from "./pile.ts";
import { initPlans, onPlanChange, renderPlanBars, resyncPlans } from "./plans.ts";
import { ask, choiceChips, countBadge, fromOptionValue, optionValue, toast, toggleTheme } from "./kit.ts";
import { initSprint, onSprintChange, resyncSprint, sprintViews } from "./sprint.ts";
import { initQueue, onQueueChange, pickTicket, queueViews, resyncQueue } from "./queue.ts";
import { STATUS_LABEL, api, errorText, esc, refProject } from "./format.ts";



/* ===== State ===== */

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
  systemsViews.overview,
  ...pileViews,
  systemsViews.pipeline,
  ...attentionViews,
  systemsViews.roadmap,
  ...queueViews,
  ...sprintViews,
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

/* The top menu: eight menus, each holding one or more views as sub-tabs (nav.ts). */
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
  const showSubs = menu.subs.length > 1 && view !== "project" && !menu.pageTabs;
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

/* ===== หน้าระบบ (#/p/<code>) ===== */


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
    state.page = { ...state.page, error: errorText(err) };
  }
  if (live) {
    liveRender();
    return;
  }
  render();
}

function renderProjectPage(code: string): string {
  const page = state.page;
  const back = `<a class="back-link" href="#/overview">← ระบบทั้งหมด</a>`;
  if (!page || page.code !== code || (!page.project && !page.error)) {
    return `${back}<div class="panel empty"><wa-spinner aria-hidden="true"></wa-spinner><p class="muted">กำลังโหลด ${esc(code)}…</p></div>`;
  }
  if (!page.project) {
    return `${back}<div class="panel empty"><h2>เปิดระบบ ${esc(code)} ไม่ได้</h2><p class="muted">${esc(page.error ?? "")}</p></div>`;
  }
  return renderProjectView({ project: page.project, tickets: page.tickets, activity: page.activity, tab: page.tab, openRef: openTicketRef() });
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
    toast(errorText(err), "danger");
  }
  render();
  await loadProjectPage(page.code);
}

async function patchTicket(ref: string, patch: Record<string, unknown>, message?: string) {
  try {
    await api<{ ticket: Ticket }>(`/api/tickets/${encodeURIComponent(ref)}`, { method: "PATCH", body: patch });
    if (message) toast(message, "success");
  } catch (err) {
    toast(errorText(err), "danger");
  }
  // Re-read so progress, Blocked by and the header stay in step with the server.
  if (state.page) await loadProjectPage(state.page.code);
}

const mainView = $("mainView");

mainView.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  const ticket = target.closest<HTMLElement>(".ticket-card");
  // A PR or staging link on the card opens in its own tab, not the Ticket.
  if (ticket && !target.closest("a")) return openTicket(ticket.dataset.ref!, { from: ticket });
  const phase = target.closest<HTMLElement>("[data-set-phase]");
  if (phase) return void patchProject({ phase: phase.dataset.setPhase as Phase }, `เปลี่ยนเฟสเป็น ${phase.dataset.setPhase}`);
  if (target.closest("[data-clear-blocker]")) {
    const health = state.page?.project?.health === "Blocked" ? { health: "On Track" as Health } : {};
    return void patchProject({ blocker: "", ...health }, "เคลียร์ Blocker แล้ว");
  }
  if (target.closest("[data-set-blocker]")) {
    e.preventDefault();
    return void askBlocker();
  }
  if (target.closest("[data-show-done]") && state.page) {
    showAllDone(state.page.code);
    return renderPage();
  }
  if (target.closest("[data-ticket-add-focus]") && state.page) {
    // ＋ Ticket: the add box at the foot of the ต้องทำ lane, on the Tickets tab.
    state.page.tab = "tickets";
    renderPage();
    return focusLater("[data-add-ticket] wa-input");
  }
});

async function askBlocker() {
  const current = state.page?.project?.blocker ?? "";
  const text = await ask("Blocker ของระบบนี้", {
    confirmLabel: "บันทึก",
    input: { label: "อะไรขวางอยู่", placeholder: current || "เช่น รอ API key จากธนาคาร" },
  });
  if (text === null || text === current) return;
  await patchProject({ blocker: text }, "บันทึก Blocker แล้ว");
}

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
  // Enter in the band's Next Focus saves it (the textarea only grows to fit).
  const focusLine = (e.target as HTMLElement).closest?.<HTMLElement>(".band-focus");
  if (e.key === "Enter" && focusLine) {
    e.preventDefault();
    focusLine.blur();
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
      return toast(errorText(err), "danger");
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
  // Ready (queued, the default) goes straight into the queue; Backlog keeps it as a draft.
  const status = (form.querySelector('wa-select[name="status"]') as unknown as { value: string } | null)?.value === "draft" ? "draft" : "queued";
  try {
    const { ticket } = await api<{ ticket: Ticket }>(`/api/projects/${encodeURIComponent(code)}/tickets`, {
      method: "POST",
      body: { title, status },
    });
    toast(status === "draft" ? `เพิ่ม ${ticket.ref} เข้า Backlog แล้ว` : `เพิ่ม ${ticket.ref} เข้าคิวแล้ว`, "success");
  } catch (err) {
    toast(errorText(err), "danger");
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

$("phaseChoice").innerHTML = choiceChips(PHASES.map((p) => ({ value: optionValue(p), label: p })));
$("healthChoice").innerHTML = choiceChips(HEALTHS.map((h) => ({ value: optionValue(h), label: h })));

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
    formError.textContent = errorText(err);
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
    state.loadError = errorText(err);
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
initSystems({
  render,
  toast,
  projects: () => state.projects,
  loadError: () => state.loadError,
  banner: () => renderPlanBars(),
  reload: () => load(true),
});
initSprint({ render, liveRender: () => liveRender(), projects: () => state.projects, currentViewId: routeView });
initDrawer({
  changed(ticket) {
    if (state.page?.code === ticket.project) loadProjectPage(ticket.project);
  },
});
onRoute();
initAgents({ render, liveRender, toast, projects: () => state.projects, currentViewId: routeView });
initMachines({ render, liveRender, toast, currentViewId: routeView });
initInbox({ render, liveRender, toast, projects: () => state.projects });
initPile({ render, projects: () => state.projects });
initQueue({
  render,
  liveRender,
  picked: (ticket) => {
    if (state.page?.code === ticket.project) loadProjectPage(ticket.project);
    refreshDrawer(ticket.ref);
  },
});
initPlans({ liveRender });
initToday({ projects: () => state.projects, loadError: () => state.loadError, liveRender, currentViewId: routeView });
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
    onSprintChange(change);
    onPlanChange(change);
    onNoteChange(change);
    onDrawerChange(change);
    onTodayChange(change);
  },
  resync() {
    if (state.page) loadProjectPage(state.page.code, true);
    load(true);
    resyncAgents();
    resyncMachines();
    resyncInbox();
    resyncQueue();
    resyncSprint();
    resyncPlans();
    resyncNotes();
    resyncDrawer();
    resyncToday();
  },
  status: setLive,
});
