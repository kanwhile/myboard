import { keepTicket, viewQuery } from "./ticket-route.ts";
import { HEALTHS, PHASES, matchesFilter, type Phase, type Project, type ProjectFilter } from "../src/core/domain.ts";
import { THAI_MONTHS, api, errorText, esc, projectHref, shortDate } from "./format.ts";
import { fromOptionValue, optionValue, pageHead, pill } from "./kit.ts";
import { healthHue } from "./meaning.ts";
import { dueLabel, focusLine, healthPill, phasePill, progressRing, systemCard } from "./system-card.ts";

/**
 * The ระบบ menu (redesign ticket 06): one page with four sub-tabs — การ์ด,
 * ตาราง, Phase Pipeline, Roadmap — under one search box and one set of
 * เฟส / สุขภาพงาน filters that stay put while switching sub-tabs.
 *
 * Routes stay as they were: `#/overview` (การ์ด, or ตาราง with
 * `?layout=table`), `#/pipeline`, `#/roadmap`, each with the filters in the
 * `?query`. Filtering uses Board Core's own rule (`matchesFilter`).
 */

export type SystemsContext = {
  render(): void;
  toast(message: string, variant?: "success" | "danger"): void;
  projects(): Project[];
  loadError(): string;
  /** Shown above the cards / table (the "OpenBot ส่งแผน" bars, plans.ts). */
  banner(): string;
  /** Re-read ระบบ after a write (live updates also arrive). */
  reload(): void;
};

type ViewId = "overview" | "pipeline" | "roadmap";
type Layout = "cards" | "table";
type SubTab = Layout | "pipeline" | "roadmap";

const SUB_TABS: { id: SubTab; label: string; icon: string }[] = [
  { id: "cards", label: "การ์ด", icon: "grid-2" },
  { id: "table", label: "ตาราง", icon: "table" },
  { id: "pipeline", label: "Phase Pipeline", icon: "columns" },
  { id: "roadmap", label: "Roadmap", icon: "bars-staggered" },
];

const LAYOUT_KEY = "devboard-layout";

const state = {
  filter: {} as ProjectFilter,
  layout: (localStorage.getItem(LAYOUT_KEY) === "table" ? "table" : "cards") as Layout,
};

let ctx: SystemsContext;

export const systemsViews = {
  overview: { id: "overview", label: "ระบบ", render: () => renderSystems("overview") },
  pipeline: { id: "pipeline", label: "Phase Pipeline", render: () => renderSystems("pipeline") },
  roadmap: { id: "roadmap", label: "Roadmap", render: () => renderSystems("roadmap") },
};

export function initSystems(context: SystemsContext) {
  ctx = context;
  const main = document.getElementById("mainView")!;
  main.addEventListener("click", onClick);
  main.addEventListener("input", onFilterInput);
  main.addEventListener("change", onFilterInput);
  main.addEventListener("keydown", onKeydown);
  main.addEventListener("wa-tab-show", onSubTab);
  main.addEventListener("dragstart", onDragStart);
  main.addEventListener("dragend", onDragEnd);
  main.addEventListener("dragover", onDragOver);
  main.addEventListener("drop", onDrop);
}

/* ===== The page: head → sub-tabs + search + filters → the sub-tab's body ===== */

function subTabOf(view: ViewId): SubTab {
  return view === "overview" ? state.layout : view;
}

function renderSystems(view: ViewId): string {
  // A hash with filters (reload, a shared link, Back) wins; otherwise the filters follow the owner across sub-tabs.
  readHash();
  writeHash(view);
  const projects = ctx.projects();
  const head = pageHead({ eyebrow: `ระบบ · ${projects.length}`, title: "ทุกระบบที่กำลังพัฒนา", size: "m" });
  if (ctx.loadError()) {
    return `<div class="page">${head}${emptyState("โหลดข้อมูลไม่สำเร็จ", esc(ctx.loadError()))}</div>`;
  }
  if (!projects.length) {
    return `<div class="page">${head}${emptyState(
      "ยังไม่มีระบบบนบอร์ด",
      "เพิ่มระบบแรกเพื่อเริ่มติดตามงาน",
      `<wa-button class="ink" data-open-add><wa-icon slot="start" name="plus"></wa-icon>ระบบใหม่</wa-button>`,
    )}</div>`;
  }
  return `
    <div class="page systems-page" data-systems="${view}">
      ${head}
      ${renderBar(view)}
      ${view === "overview" ? ctx.banner() : ""}
      <div class="systems-body" data-systems-results>${renderBody(view)}</div>
    </div>`;
}

function renderBody(view: ViewId): string {
  const list = filtered();
  if (!list.length) return noMatch();
  if (view === "pipeline") return renderPipeline(list);
  if (view === "roadmap") return renderRoadmap(list);
  return state.layout === "table" ? renderTable(list) : `<div class="sys-grid">${list.map(systemCard).join("")}</div>`;
}

function filtered(): Project[] {
  return ctx.projects().filter((p) => matchesFilter(p, state.filter));
}

function hasFilter() {
  const f = state.filter;
  return Boolean(f.q || f.phase || f.health || f.stale);
}

function emptyState(title: string, body: string, action = ""): string {
  return `
    <div class="panel sys-empty">
      <wa-icon name="grid-2" aria-hidden="true"></wa-icon>
      <h2>${esc(title)}</h2>
      <p class="muted">${body}</p>
      ${action}
    </div>`;
}

function noMatch(): string {
  return emptyState(
    "ไม่พบระบบที่ตรงกับการค้นหา / ตัวกรอง",
    "ลองค้นด้วยคำอื่น หรือล้างตัวกรอง",
    `<wa-button appearance="outlined" data-sys-clear>ล้างตัวกรอง</wa-button>`,
  );
}

/* ===== Filters in the URL hash: #/overview?layout=table&phase=…&health=…&q=…&stale=1 ===== */

/** Take the filters (and layout) from the hash when it carries a `?query`. Unknown values are ignored. */
function readHash() {
  // An open Ticket (`ticket=`) is not a filter.
  const params = viewQuery(location.hash);
  if (!params) return;
  const f: ProjectFilter = {};
  const q = params.get("q")?.trim();
  if (q) f.q = q;
  const phase = params.get("phase");
  if (phase && (PHASES as readonly string[]).includes(phase)) f.phase = phase as Phase;
  const health = params.get("health");
  if (health && (HEALTHS as readonly string[]).includes(health)) f.health = health as Project["health"];
  if (params.get("stale") === "1") f.stale = true;
  state.filter = f;
  const layout = params.get("layout");
  if (layout === "table" || layout === "cards") setLayout(layout);
}

/** Put the current filters in the hash without a new history entry (and without a hashchange). */
function writeHash(view: ViewId) {
  const params = new URLSearchParams();
  const f = state.filter;
  if (view === "overview" && state.layout === "table") params.set("layout", "table");
  if (f.phase) params.set("phase", f.phase);
  if (f.health) params.set("health", f.health);
  if (f.q) params.set("q", f.q);
  if (f.stale) params.set("stale", "1");
  const query = params.toString();
  const hash = keepTicket(`#/${view}${query ? `?${query}` : ""}`);
  if (location.hash !== hash) history.replaceState(null, "", hash);
}

function setLayout(layout: Layout) {
  state.layout = layout;
  localStorage.setItem(LAYOUT_KEY, layout);
}

function currentView(): ViewId | null {
  return (document.querySelector<HTMLElement>("[data-systems]")?.dataset.systems as ViewId | undefined) ?? null;
}

const ALL = "__all";

function renderBar(view: ViewId): string {
  const f = state.filter;
  const tabs = SUB_TABS.map(
    (t) => `<wa-tab slot="nav" panel="${t.id}"><wa-icon name="${t.icon}"></wa-icon>${esc(t.label)}</wa-tab>`,
  ).join("");
  return `
    <div class="systems-bar">
      <wa-tab-group class="subnav" data-sys-tabs active="${subTabOf(view)}" aria-label="มุมมองของระบบ" without-scroll-controls>${tabs}</wa-tab-group>
      <span class="spacer"></span>
      <div class="systems-filters" role="search" aria-label="ค้นหาและกรองระบบ">
        <wa-input pill size="s" class="sr-label sys-search" label="ค้นหาระบบ" type="search" placeholder="ค้นชื่อ รหัส หรือ Blocker"
          value="${esc(f.q ?? "")}" data-sys-filter="q" with-clear autocomplete="off"><wa-icon slot="start" name="search"></wa-icon></wa-input>
        <wa-select pill size="s" class="sr-label sys-select" label="เฟส" data-sys-filter="phase" value="${f.phase ? optionValue(f.phase) : ALL}">
          <wa-option value="${ALL}">ทุกเฟส</wa-option>
          ${PHASES.map((p) => `<wa-option value="${optionValue(p)}">${esc(p)}</wa-option>`).join("")}
        </wa-select>
        <wa-select pill size="s" class="sr-label sys-select" label="สุขภาพงาน" data-sys-filter="health" value="${f.health ? optionValue(f.health) : ALL}">
          <wa-option value="${ALL}">ทุกสุขภาพงาน</wa-option>
          ${HEALTHS.map((h) => `<wa-option value="${optionValue(h)}">${esc(h)}</wa-option>`).join("")}
        </wa-select>
        <wa-checkbox size="s" data-sys-filter="stale" ${f.stale ? "checked" : ""}>นิ่งเกิน 7 วัน</wa-checkbox>
        ${hasFilter() ? `<wa-button size="s" appearance="plain" data-sys-clear>ล้างตัวกรอง</wa-button>` : ""}
      </div>
    </div>`;
}

function onFilterInput(e: Event) {
  const el = (e.target as HTMLElement).closest<HTMLElement & { value: string; checked: boolean }>("[data-sys-filter]");
  if (!el) return;
  // Typing re-renders only the results, so the search box keeps focus.
  const key = el.dataset.sysFilter;
  if (e.type === "input" && key !== "q") return;
  const f = { ...state.filter };
  if (key === "q") f.q = el.value.trim() || undefined;
  if (key === "phase") f.phase = el.value === ALL ? undefined : (fromOptionValue(el.value) as Phase);
  if (key === "health") f.health = el.value === ALL ? undefined : (fromOptionValue(el.value) as Project["health"]);
  if (key === "stale") f.stale = el.checked || undefined;
  if (key === "q" && f.q === state.filter.q) return; // `change` after `input`: nothing new
  state.filter = f;
  const view = currentView();
  if (view) writeHash(view);
  if (key === "q") renderResults();
  else ctx.render();
}

/** Re-draw only the results (keeps the search box and its caret). */
function renderResults() {
  const view = currentView();
  const out = document.querySelector<HTMLElement>("[data-systems-results]");
  if (!view || !out) return;
  out.innerHTML = renderBody(view);
  // The clear button appears / disappears with the filters.
  const filters = document.querySelector(".systems-filters");
  const clear = filters?.querySelector("[data-sys-clear]");
  if (hasFilter() && !clear) filters?.insertAdjacentHTML("beforeend", `<wa-button size="s" appearance="plain" data-sys-clear>ล้างตัวกรอง</wa-button>`);
  if (!hasFilter()) clear?.remove();
}

/** A sub-tab picked: go to its route; the filters come along (they are module state). */
function onSubTab(e: Event) {
  const group = e.target as HTMLElement;
  if (!group.matches("[data-sys-tabs]")) return;
  const view = currentView();
  const sub = (e as CustomEvent<{ name: string }>).detail.name as SubTab;
  if (!view || sub === subTabOf(view)) return;
  if (sub === "cards" || sub === "table") {
    setLayout(sub);
    if (view === "overview") return ctx.render();
    location.hash = "#/overview";
    return;
  }
  location.hash = `#/${sub}`;
}

/* ===== ตาราง ===== */

function renderTable(projects: Project[]): string {
  return `
    <div class="panel sys-table-wrap">
      <table class="sys-table">
        <thead>
          <tr>
            <th scope="col">ระบบ</th>
            <th scope="col">เฟส</th>
            <th scope="col">สุขภาพงาน</th>
            <th scope="col">ความคืบหน้า</th>
            <th scope="col">Next Focus / Blocker</th>
            <th scope="col">กำหนดส่ง</th>
          </tr>
        </thead>
        <tbody>${projects.map(tableRow).join("")}</tbody>
      </table>
    </div>`;
}

function tableRow(p: Project): string {
  const t = p.tickets;
  return `
    <tr data-sys-open="${esc(p.code)}">
      <td>
        <a class="sys-row-name" href="${projectHref(p.code)}">${esc(p.name)}</a>
        <div class="sys-code">${esc(p.code)}</div>
      </td>
      <td>${phasePill(p)}</td>
      <td>${healthPill(p.health)}</td>
      <td>
        <div class="sys-track-cell">
          <wa-progress-bar value="${t.progress}" label="${esc(`ความคืบหน้า ${p.name}`)}" class="sys-track hue-${healthHue(p.health)}"></wa-progress-bar>
          <span class="muted small">${t.progress}%</span>
        </div>
      </td>
      <td class="sys-focus-cell">${focusLine(p)}</td>
      <td class="muted nowrap">${dueLabel(p)}</td>
    </tr>`;
}

/* ===== Phase Pipeline ===== */

function renderPipeline(projects: Project[]): string {
  return `
    <p class="muted small">ลากการ์ดข้ามคอลัมน์ หรือกดลูกศรซ้าย / ขวาเพื่อเปลี่ยนเฟส — บอร์ดบันทึกลงความเคลื่อนไหวของระบบ</p>
    <div class="phase-board">
      ${PHASES.map((phase, i) => {
        const list = projects.filter((p) => p.phase === phase);
        return `
          <section class="phase-col" data-sys-drop="${esc(phase)}" aria-label="${esc(phase)}">
            <h3><span>${esc(phase)}</span><span class="muted">${list.length}</span></h3>
            ${list.length ? list.map((p) => phaseCard(p, i)).join("") : '<div class="phase-empty">ยังไม่มีระบบในเฟสนี้</div>'}
          </section>`;
      }).join("")}
    </div>`;
}

function phaseCard(p: Project, i: number): string {
  const move = (dir: -1 | 1) => {
    const disabled = dir === -1 ? i === 0 : i === PHASES.length - 1;
    const word = dir === -1 ? "ก่อนหน้า" : "ถัดไป";
    return `<wa-button size="s" appearance="plain" data-sys-move="${esc(p.code)}" data-dir="${dir}" ${disabled ? "disabled" : ""} title="ย้ายไปเฟส${word}">
      <wa-icon name="${dir === -1 ? "chevron-left" : "chevron-right"}" label="ย้าย ${esc(p.code)} ไปเฟส${word}"></wa-icon></wa-button>`;
  };
  return `
    <article class="phase-card" draggable="true" data-sys-drag="${esc(p.code)}" data-sys-open="${esc(p.code)}"
      tabindex="0" aria-label="${esc(`${p.code} ${p.name} — ${p.phase}`)}">
      <span class="sys-code">${esc(p.code)}</span>
      <b class="phase-name">${esc(p.name)}</b>
      ${p.health !== "On Track" ? `<span>${healthPill(p.health)}</span>` : ""}
      ${p.blocker ? `<span class="phase-blocker">ติด: ${esc(p.blocker)}</span>` : ""}
      <div class="phase-move">${move(-1)}${progressRing(p, "s")}${move(1)}</div>
    </article>`;
}

async function movePhase(code: string, phase: Phase) {
  const p = ctx.projects().find((x) => x.code === code);
  if (!p || p.phase === phase) return;
  p.phase = phase; // optimistic; the server's project.updated replaces it
  ctx.render();
  try {
    await api(`/api/projects/${encodeURIComponent(code)}`, { method: "PATCH", body: { phase } });
    ctx.toast(`ย้าย ${code} → ${phase}`, "success");
  } catch (err) {
    ctx.toast(errorText(err), "danger");
  }
  ctx.reload();
}

let dragging: string | null = null;

function onDragStart(e: DragEvent) {
  const card = (e.target as HTMLElement).closest<HTMLElement>("[data-sys-drag]");
  if (!card) return;
  dragging = card.dataset.sysDrag!;
  card.classList.add("is-dragging");
  e.dataTransfer?.setData("text/plain", dragging);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
}

function onDragEnd(e: DragEvent) {
  (e.target as HTMLElement).closest?.("[data-sys-drag]")?.classList.remove("is-dragging");
  dragging = null;
  document.querySelectorAll(".phase-col.drag-over").forEach((el) => el.classList.remove("drag-over"));
}

function onDragOver(e: DragEvent) {
  const col = (e.target as HTMLElement).closest<HTMLElement>("[data-sys-drop]");
  if (!col || !dragging) return;
  e.preventDefault();
  document.querySelectorAll(".phase-col.drag-over").forEach((el) => el !== col && el.classList.remove("drag-over"));
  col.classList.add("drag-over");
}

function onDrop(e: DragEvent) {
  const col = (e.target as HTMLElement).closest<HTMLElement>("[data-sys-drop]");
  const code = dragging;
  if (!col || !code) return;
  e.preventDefault();
  col.classList.remove("drag-over");
  dragging = null;
  void movePhase(code, col.dataset.sysDrop as Phase);
}

/* ===== Roadmap ===== */

const DAY_MS = 24 * 60 * 60 * 1000;
const toDay = (iso: string) => Date.parse(iso.slice(0, 10) + "T00:00:00Z");

function renderRoadmap(projects: Project[]): string {
  const today = toDay(new Date().toISOString());
  const rows = projects.map((p) => {
    const start = toDay(p.startDate ?? p.createdAt);
    const end = p.targetDate ? toDay(p.targetDate) : null;
    return { p, start, end };
  });
  // Whole months around every bar and today, at least four.
  const lo = new Date(Math.min(today, ...rows.map((r) => r.start)));
  const hi = new Date(Math.max(today + 14 * DAY_MS, ...rows.map((r) => r.end ?? r.start)));
  const min = Date.UTC(lo.getUTCFullYear(), lo.getUTCMonth(), 1);
  const max = Math.max(Date.UTC(hi.getUTCFullYear(), hi.getUTCMonth() + 1, 1), Date.UTC(lo.getUTCFullYear(), lo.getUTCMonth() + 4, 1));
  const pct = (t: number) => ((t - min) / (max - min)) * 100;
  const months: { label: string; left: number; width: number; now: boolean }[] = [];
  for (let d = new Date(min); d.getTime() < max; ) {
    const from = d.getTime();
    const now = today >= from && today < Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    const label = `${THAI_MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`;
    d.setUTCMonth(d.getUTCMonth() + 1);
    months.push({ label, left: pct(from), width: pct(d.getTime()) - pct(from), now });
  }
  const todayLeft = pct(today);
  const grid = months.map((m) => `<span class="rm-line" style="left:${m.left}%" aria-hidden="true"></span>`).join("");
  const todayLine = `<span class="rm-today" style="left:${todayLeft}%" aria-hidden="true"></span>`;
  const lanes = rows
    .map(({ p, start, end }) => {
      const shipped = p.phase === "Deployed / Live" || p.phase === "Maintenance / On Hold";
      const late = !shipped && end !== null && end < today && p.tickets.progress < 100;
      // No กำหนดส่ง: a quiet dashed bar from the start to the edge, saying so.
      const right = end ?? max;
      const left = pct(start);
      const width = Math.max(pct(Math.max(right, start + DAY_MS)) - left, 3);
      const text = !end
        ? "ยังไม่มีกำหนดส่ง"
        : `${p.health === "On Track" ? `${p.tickets.progress}%` : p.health} · ส่ง ${shortDate(p.targetDate)}${late ? " · เลยกำหนด" : ""}`;
      const title = `${p.code}: ${shortDate((p.startDate ?? p.createdAt).slice(0, 10))} – ${end ? shortDate(p.targetDate) : "ไม่มีกำหนดส่ง"} · ${p.tickets.progress}%`;
      return `
        <div class="rm-name" data-sys-open="${esc(p.code)}">
          <a href="${projectHref(p.code)}">${esc(p.name)}</a>
          <span class="sys-code">${esc(p.code)}</span>
        </div>
        <div class="rm-lane" data-sys-open="${esc(p.code)}">
          ${grid}${todayLine}
          <div class="rm-bar ${end ? `hue-${healthHue(p.health)}` : "no-target"}${late ? " is-late" : ""}" style="left:${left}%;width:${width}%" title="${esc(title)}">
            <span class="rm-text">${esc(text)}</span>
          </div>
        </div>`;
    })
    .join("");
  return `
    <div class="panel rm">
      <div class="rm-legend">
        <span class="muted small">แถบจากวันเริ่มถึงกำหนดส่ง สีตามสุขภาพงาน · เส้นสีส้มคือวันนี้ (${shortDate(new Date(today).toISOString().slice(0, 10))})</span>
        <span class="spacer"></span>
        ${pill("success", "On Track", { dot: true })}${pill("warning", "At Risk", { dot: true })}${pill("danger", "Blocked", { dot: true })}
      </div>
      <div class="rm-scroll">
        <div class="rm-grid">
          <div class="rm-head-name muted small">ระบบ</div>
          <div class="rm-head-lane" aria-hidden="true">
            ${months.map((m) => `<span class="rm-month${m.now ? " is-now" : ""}" style="left:${m.left}%;width:${m.width}%">${m.label}</span>`).join("")}
          </div>
          ${lanes}
        </div>
      </div>
    </div>`;
}

/* ===== Clicks and keys ===== */

function onClick(e: MouseEvent) {
  const target = e.target as HTMLElement;
  if (!target.closest("[data-systems]")) return;
  if (target.closest("[data-sys-clear]")) {
    state.filter = {};
    const view = currentView();
    if (view) writeHash(view);
    return ctx.render();
  }
  const move = target.closest<HTMLElement>("[data-sys-move]");
  if (move) {
    if (move.hasAttribute("disabled")) return;
    step(move.dataset.sysMove!, Number(move.dataset.dir) as -1 | 1);
    return;
  }
  const open = target.closest<HTMLElement>("[data-sys-open]");
  if (open && !target.closest("a, button, wa-button")) location.hash = projectHref(open.dataset.sysOpen!);
}

/** Move a ระบบ one เฟส left (-1) or right (1). */
function step(code: string, dir: -1 | 1) {
  const p = ctx.projects().find((x) => x.code === code);
  const next = p && PHASES[PHASES.indexOf(p.phase) + dir];
  if (p && next) return movePhase(p.code, next);
}

function onKeydown(e: KeyboardEvent) {
  const card = (e.target as HTMLElement).closest<HTMLElement>("[data-sys-drag]");
  if (!card || e.target !== card) return;
  if (e.key === "Enter") location.hash = projectHref(card.dataset.sysOpen!);
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    const code = card.dataset.sysDrag!;
    void step(code, e.key === "ArrowLeft" ? -1 : 1)?.then(() =>
      requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-sys-drag="${CSS.escape(code)}"]`)?.focus()),
    );
  }
}
