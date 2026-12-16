import { HEALTHS, PHASES, type Health, type Phase, type Project } from "../src/core/domain.ts";
import { agentViews, initAgents, onAgentChange, resyncAgents } from "./agents.ts";
import { connectLive, createRenderGuard } from "./live.ts";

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

const state = {
  projects: [] as Project[],
  loadError: "" as string,
};

/* ===== Routing (hash based: #/overview, later #/inbox, #/p/<code> …) ===== */

type View = { id: string; label: string; render: () => string };

const VIEWS: View[] = [{ id: "overview", label: "Command Center", render: renderOverview }, ...agentViews];
const DEFAULT_VIEW = "overview";

function currentView(): View {
  const id = location.hash.replace(/^#\/?/, "").split("/")[0] || "";
  return VIEWS.find((v) => v.id === id) ?? VIEWS.find((v) => v.id === DEFAULT_VIEW)!;
}

window.addEventListener("hashchange", render);

/* ===== Rendering ===== */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function render() {
  const view = currentView();
  if (location.hash !== `#/${view.id}`) {
    history.replaceState(null, "", `#/${view.id}`);
  }
  $("viewTabs").innerHTML = VIEWS.map(
    (v) =>
      `<a class="tab" href="#/${v.id}" ${v.id === view.id ? 'aria-current="page"' : ""}>${esc(v.label)}</a>`,
  ).join("");
  $("mainView").innerHTML = view.render();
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
  return `<div class="grid-cards">${state.projects.map(renderProjectCard).join("")}</div>`;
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
      </div>
      <div class="focus-box">
        <div><span class="label">Next Focus: </span><span class="value">${p.nextFocus ? esc(p.nextFocus) : '<span class="label">—</span>'}</span></div>
        ${p.blocker ? `<div class="blocker"><b>Blocker: </b>${esc(p.blocker)}</div>` : ""}
      </div>
      <div class="card-foot">
        <span>ส่ง ${shortDate(p.targetDate)} · <span class="${p.stale ? "stale-text" : ""}">${updated}</span></span>
        ${p.stack.length ? `<span class="category">${esc(p.stack.slice(0, 3).join(", "))}</span>` : ""}
      </div>
    </article>`;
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

async function load() {
  try {
    state.projects = (await api<{ projects: Project[] }>("/api/projects")).projects;
    state.loadError = "";
  } catch (err) {
    state.loadError = err instanceof Error ? err.message : String(err);
  }
  render();
}

/* ===== Live updates ===== */

/** Re-render for a pushed change, without wiping a field being typed in or a drag. */
const liveRender = createRenderGuard(() => $("mainView"), render);

function applyProjectChange(type: string, project: Project) {
  const i = state.projects.findIndex((p) => p.code === project.code);
  if (i === -1) {
    if (type === "project.created" || type === "project.updated") state.projects.push(project);
  } else state.projects[i] = project;
}

function setLive(online: boolean) {
  const el = $("liveStatus");
  el.dataset.online = String(online);
  el.title = online ? "อัปเดตสด" : "ขาดการเชื่อมต่อ — กำลังเชื่อมต่อใหม่";
  el.lastElementChild!.textContent = online ? "สด" : "กำลังเชื่อมต่อใหม่…";
}

render();
load();
initAgents({ render, liveRender, toast, projects: () => state.projects, currentViewId: () => currentView().id });
connectLive({
  change(change) {
    if (change.toast) toast(change.toast);
    if (change.type.startsWith("project.") && change.data) {
      applyProjectChange(change.type, change.data as Project);
      liveRender();
    }
    onAgentChange(change);
  },
  async resync() {
    await load();
    resyncAgents();
  },
  status: setLive,
});
