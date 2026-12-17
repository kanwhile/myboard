import { keepTicket, viewQuery } from "./ticket-route.ts";
import { HEALTHS, PHASES, matchesFilter, type Phase, type Project, type ProjectFilter } from "../src/core/domain.ts";
import { THAI_MONTHS, api, codeTag, esc, healthTone, phaseTone, projectHref, shortDate, updatedLabel } from "./format.ts";
import { fromOptionValue, optionValue, pill } from "./kit.ts";
import { requeueButton } from "./queue.ts";

/**
 * Command Center views over every ระบบ (ticket 10): the number strip, search +
 * filters, card / table layout, Phase Pipeline, Attention Needed and Roadmap.
 * Filtering uses Board Core's own rule (`matchesFilter`) on live state.
 */

export type AttentionItem = Project & { reasons: string[]; quotaStopped: string[] };

export type OverviewContext = {
  render(): void;
  toast(message: string, variant?: "success" | "danger"): void;
  projects(): Project[];
  loadError(): string;
  /** ระบบ card as the Command Center draws it (app.ts). */
  card(p: Project): string;
  attention(): AttentionItem[];
  inbox(): { open: number; blocking: number; byProject: Record<string, { open: number; blocking: number }> };
  /** Title of the first todo an Agent is blocked on in this ระบบ, if any. */
  blockingTodo(code: string): string | null;
  /** Re-read ระบบ and Attention after a write (live updates also arrive). */
  reload(): void;
  /** Shown above the numbers on the Command Center view only (the "OpenBot ส่งแผน" bars, ticket 05). */
  banner(): string;
};

type Layout = "cards" | "table";
const LAYOUT_KEY = "devboard-layout";

const state = {
  filter: {} as ProjectFilter,
  layout: (localStorage.getItem(LAYOUT_KEY) === "table" ? "table" : "cards") as Layout,
};

let ctx: OverviewContext;

export const overviewViews = {
  overview: { id: "overview", label: "Command Center", render: () => withControls("overview", renderCardsOrTable) },
  pipeline: { id: "pipeline", label: "Phase Pipeline", render: () => withControls("pipeline", renderPipeline) },
  attention: {
    id: "attention",
    label: "ต้องโฟกัส",
    render: () => withControls("attention", renderAttention),
    badge: () => ctx.attention().length,
  },
  roadmap: { id: "roadmap", label: "Roadmap", render: () => withControls("roadmap", renderRoadmap) },
};

type ViewId = keyof typeof overviewViews;

export function initOverview(context: OverviewContext) {
  ctx = context;
  const main = document.getElementById("mainView")!;
  main.addEventListener("click", onClick);
  main.addEventListener("input", onFilterInput);
  main.addEventListener("change", onFilterInput);
  main.addEventListener("keydown", onKeydown);
  main.addEventListener("dragstart", onDragStart);
  main.addEventListener("dragend", onDragEnd);
  main.addEventListener("dragover", onDragOver);
  main.addEventListener("drop", onDrop);
}

/* ===== Shared frame: number strip + filters + results ===== */

function withControls(view: ViewId, body: (projects: Project[]) => string): string {
  // A hash with filters (reload, a shared link, Back) wins; otherwise the filters follow the user across views.
  const fromHash = hashFilter();
  if (fromHash) state.filter = fromHash;
  writeHash(view);
  if (ctx.loadError()) {
    return `<div class="panel empty"><h2>โหลดข้อมูลไม่สำเร็จ</h2><p class="muted">${esc(ctx.loadError())}</p></div>`;
  }
  if (ctx.projects().length === 0) {
    return `
      <div class="panel empty">
        <h2>ยังไม่มีระบบบนบอร์ด</h2>
        <p class="muted">เพิ่มระบบแรกเพื่อเริ่มติดตามงาน</p>
        <wa-button variant="brand" appearance="filled" data-open-add>เพิ่มระบบใหม่</wa-button>
      </div>`;
  }
  return `
    <div class="stack" data-overview="${view}">
      ${view === "overview" ? ctx.banner() : ""}
      ${renderKpis()}
      ${renderFilterBar(view)}
      <div data-overview-results>${body(filtered())}</div>
    </div>`;
}

function filtered(): Project[] {
  return ctx.projects().filter((p) => matchesFilter(p, state.filter));
}

/* ===== Filters in the URL hash: #/overview?phase=…&health=…&q=…&stale=1 ===== */

/** The filters in the current hash, or null when it carries none. Unknown values are ignored. */
function hashFilter(): ProjectFilter | null {
  // An open Ticket (`ticket=`) is not a filter.
  const params = viewQuery(location.hash);
  if (!params) return null;
  const f: ProjectFilter = {};
  const q = params.get("q")?.trim();
  if (q) f.q = q;
  const phase = params.get("phase");
  if (phase && (PHASES as readonly string[]).includes(phase)) f.phase = phase as Phase;
  const health = params.get("health");
  if (health && (HEALTHS as readonly string[]).includes(health)) f.health = health as Project["health"];
  if (params.get("stale") === "1") f.stale = true;
  return f;
}

/** Put the current filters in the hash without a new history entry (and without a hashchange). */
function writeHash(view: ViewId) {
  const params = new URLSearchParams();
  const f = state.filter;
  if (f.phase) params.set("phase", f.phase);
  if (f.health) params.set("health", f.health);
  if (f.q) params.set("q", f.q);
  if (f.stale) params.set("stale", "1");
  const query = params.toString();
  const hash = keepTicket(`#/${view}${query ? `?${query}` : ""}`);
  if (location.hash !== hash) history.replaceState(null, "", hash);
}

function currentViewId(): ViewId | null {
  return (document.querySelector<HTMLElement>("[data-overview]")?.dataset.overview as ViewId | undefined) ?? null;
}

function hasFilter() {
  const f = state.filter;
  return Boolean(f.q || f.phase || f.health || f.stale);
}

/* ===== ตัวเลขสรุปด้านบน ===== */

type Kpi = { id: string; title: string; value: number; sub: string; accent: string; href: string };

function renderKpis(): string {
  const projects = ctx.projects();
  const building = projects.filter((p) => p.phase === "In Development" || p.phase === "Testing / UAT");
  const tickets = projects.reduce(
    (n, p) => ({ total: n.total + p.tickets.total, active: n.active + p.tickets.active, queued: n.queued + p.tickets.queued }),
    { total: 0, active: 0, queued: 0 },
  );
  const attention = ctx.attention().length;
  const { open, blocking } = ctx.inbox();
  const live = projects.filter((p) => p.phase === "Deployed / Live").length;
  const kpis: Kpi[] = [
    { id: "all", title: "ระบบทั้งหมด", value: projects.length, sub: "ระบบที่อยู่ในการดูแล", accent: "var(--primary)", href: "#/overview" },
    {
      id: "building",
      title: "กำลังพัฒนา / UAT",
      value: building.length,
      sub: `Tickets ${tickets.total} · ทำอยู่ ${tickets.active} · รอทำ ${tickets.queued}`,
      accent: "var(--info)",
      href: "#/pipeline",
    },
    {
      id: "attention",
      title: "ต้องโฟกัส / ติดปัญหา",
      value: attention,
      sub: "Blocked, At Risk, นิ่ง ≥ 7 วัน, Agent รอ",
      accent: attention ? "var(--error)" : "var(--success)",
      href: "#/attention",
    },
    {
      id: "inbox",
      title: "รอคุณ (Todo จาก Agent)",
      value: open,
      sub: blocking ? `Agent หยุดรออยู่ ${blocking} เรื่อง` : "ไม่มีเรื่องด่วน",
      accent: open ? "var(--warning)" : "var(--success)",
      href: "#/inbox",
    },
    { id: "live", title: "ออนไลน์แล้ว (Live)", value: live, sub: "ส่งมอบขึ้น Production แล้ว", accent: "var(--success)", href: "#/overview" },
  ];
  return `
    <nav class="kpis kpis-5" aria-label="ตัวเลขสรุป">
      ${kpis
        .map(
          (k) => `
        <a class="kpi-link" href="${k.href}" data-kpi="${k.id}">
          <wa-card class="kpi" style="--kpi-accent: ${k.accent}">
            <span class="kpi-title">${esc(k.title)}</span>
            <span class="kpi-value">${k.value}</span>
            <span class="kpi-sub">${esc(k.sub)}</span>
          </wa-card>
        </a>`,
        )
        .join("")}
    </nav>`;
}

/** A number sets the filters its view needs; the link itself does the routing. */
function onKpi(link: HTMLElement) {
  state.filter = link.dataset.kpi === "live" ? { phase: "Deployed / Live" } : {};
  // Already on that view: no hashchange will fire, so render here.
  if (link.getAttribute("href") === location.hash) ctx.render();
}

/* ===== ค้นหา + กรอง ===== */

const ALL = "__all";

function renderFilterBar(view: ViewId): string {
  const f = state.filter;
  return `
    <section class="panel filter-bar" aria-label="ค้นหาและกรอง">
      <wa-input size="s" class="sr-label filter-search" label="ค้นหาระบบ" type="search" placeholder="ค้นหาชื่อระบบ, รหัส หรือ Blocker…"
        value="${esc(f.q ?? "")}" data-filter="q" with-clear autocomplete="off"></wa-input>
      <wa-select size="s" class="filter-select sr-label" label="เฟส" data-filter="phase" value="${f.phase ? optionValue(f.phase) : ALL}">
        <wa-option value="${ALL}">ทุกเฟส</wa-option>
        ${PHASES.map((p) => `<wa-option value="${optionValue(p)}">${esc(p)}</wa-option>`).join("")}
      </wa-select>
      <wa-select size="s" class="filter-select sr-label" label="สุขภาพงาน" data-filter="health" value="${f.health ? optionValue(f.health) : ALL}">
        <wa-option value="${ALL}">ทุกสุขภาพงาน</wa-option>
        ${HEALTHS.map((h) => `<wa-option value="${optionValue(h)}">${esc(h)}</wa-option>`).join("")}
      </wa-select>
      <wa-checkbox size="s" data-filter="stale" ${f.stale ? "checked" : ""}>นิ่งเกิน 7 วันเท่านั้น</wa-checkbox>
      ${hasFilter() ? `<wa-button size="s" appearance="plain" data-filter-clear>ล้างตัวกรอง</wa-button>` : ""}
      <span class="spacer"></span>
      ${
        view === "overview"
          ? `<wa-button-group label="รูปแบบ" class="layout-toggle">
               ${(["cards", "table"] as const)
                 .map(
                   (l) =>
                     `<wa-button size="s" appearance="${state.layout === l ? "filled" : "outlined"}" ${state.layout === l ? 'variant="brand"' : ""} data-layout="${l}" aria-pressed="${state.layout === l}">${l === "cards" ? "การ์ด" : "ตาราง"}</wa-button>`,
                 )
                 .join("")}
             </wa-button-group>`
          : ""
      }
    </section>`;
}

function onFilterInput(e: Event) {
  const el = (e.target as HTMLElement).closest<HTMLElement & { value: string; checked: boolean }>("[data-filter]");
  if (!el) return;
  // Typing re-renders only the results, so the search box keeps focus.
  if (e.type === "input" && el.dataset.filter !== "q") return;
  const f = { ...state.filter };
  const key = el.dataset.filter;
  if (key === "q") f.q = el.value.trim() || undefined;
  if (key === "phase") f.phase = el.value === ALL ? undefined : (fromOptionValue(el.value) as Phase);
  if (key === "health") f.health = el.value === ALL ? undefined : (fromOptionValue(el.value) as Project["health"]);
  if (key === "stale") f.stale = el.checked || undefined;
  state.filter = f;
  const view = currentViewId();
  if (view) writeHash(view);
  if (key === "q") renderResults();
  else ctx.render();
}

/** Re-draw only the result list (keeps the search box and its caret). */
function renderResults() {
  const root = document.querySelector<HTMLElement>("[data-overview]");
  const out = root?.querySelector<HTMLElement>("[data-overview-results]");
  if (!root || !out) return;
  const view = root.dataset.overview as ViewId;
  out.innerHTML = { overview: renderCardsOrTable, pipeline: renderPipeline, attention: renderAttention, roadmap: renderRoadmap }[
    view
  ](filtered());
}

function noMatch() {
  return `<div class="panel empty-sm muted">ไม่พบระบบที่ตรงกับการค้นหา / ตัวกรอง</div>`;
}

/* ===== Command Center: การ์ด / ตาราง ===== */

function renderCardsOrTable(projects: Project[]): string {
  if (!projects.length) return noMatch();
  if (state.layout === "cards") return `<div class="grid-cards">${projects.map(ctx.card).join("")}</div>`;
  return `
    <div class="panel table-wrap">
      <table class="project-table">
        <thead>
          <tr>
            <th scope="col">ระบบ</th>
            <th scope="col">เฟส</th>
            <th scope="col">สุขภาพ</th>
            <th scope="col" class="col-progress">งานย่อย / ความคืบหน้า</th>
            <th scope="col">Next Focus / Blocker</th>
            <th scope="col">กำหนดส่ง</th>
            <th scope="col" class="num">อัปเดตล่าสุด</th>
          </tr>
        </thead>
        <tbody>${projects.map(tableRow).join("")}</tbody>
      </table>
    </div>`;
}

function tableRow(p: Project): string {
  const t = p.tickets;
  const todos = ctx.inbox().byProject[p.code]?.open ?? 0;
  return `
    <tr data-open-project="${esc(p.code)}">
      <td>
        <div class="row-title">${codeTag(p.code)}<a class="link-plain" href="${projectHref(p.code)}">${esc(p.name)}</a></div>
        <div class="muted small">${esc([p.category, p.stack.slice(0, 3).join(", ")].filter(Boolean).join(" · "))}${todos ? ` · <span class="waiting-text"><wa-icon name="bell" label="รอคุณ"></wa-icon> ${todos}</span>` : ""}</div>
      </td>
      <td>${pill(phaseTone(p.phase), p.phase)}</td>
      <td>${pill(healthTone(p.health), p.health, { dot: true })}</td>
      <td class="col-progress">
        <div class="progress-head"><b>${t.progress}%</b><span class="muted">${t.done}/${t.total} Tickets</span></div>
        <wa-progress-bar value="${t.progress}" label="${esc(`ความคืบหน้า ${p.name}`)}" class="bar tone-${healthTone(p.health)}"></wa-progress-bar>
        <div class="muted small">ทำอยู่ ${t.active} · รอทำ ${t.queued}${t.draft ? ` · <span class="draft-text">draft ${t.draft}</span>` : ""}</div>
      </td>
      <td class="col-focus">
        <div class="truncate">${p.nextFocus ? esc(p.nextFocus) : '<span class="muted">—</span>'}</div>
        ${p.blocker ? `<div class="truncate blocker-text">ติดขัด: ${esc(p.blocker)}</div>` : ""}
      </td>
      <td class="nowrap">${shortDate(p.targetDate)}</td>
      <td class="num nowrap ${p.stale ? "stale-text" : "muted"}">${updatedLabel(p.daysSinceUpdate)}</td>
    </tr>`;
}

/* ===== Phase Pipeline ===== */

function renderPipeline(projects: Project[]): string {
  return `
    <p class="muted small">ลากการ์ดข้ามคอลัมน์ หรือกดปุ่มลูกศรเพื่อเปลี่ยนเฟส — บันทึกลงความเคลื่อนไหวของระบบ</p>
    <div class="pipeline">
      ${PHASES.map((phase, i) => {
        const list = projects.filter((p) => p.phase === phase);
        return `
          <section class="pipe-col panel" data-drop-phase="${esc(phase)}" aria-label="${esc(phase)}">
            <h3><span>${esc(phase)}</span> <span class="muted">${list.length}</span></h3>
            <div class="pipe-list">
              ${list.length ? list.map((p) => pipeCard(p, i)).join("") : '<div class="pipe-empty muted small">ยังไม่มีระบบในเฟสนี้</div>'}
            </div>
          </section>`;
      }).join("")}
    </div>`;
}

function pipeCard(p: Project, i: number): string {
  const todos = ctx.inbox().byProject[p.code]?.open ?? 0;
  return `
    <article class="pipe-card" draggable="true" data-drag-code="${esc(p.code)}" data-open-project="${esc(p.code)}"
      tabindex="0" aria-label="${esc(`${p.code} ${p.name} — ${p.phase}`)}">
      <div class="card-top">${codeTag(p.code)}${pill(healthTone(p.health), p.health, { dot: true })}</div>
      <div class="pipe-title">${esc(p.name)}</div>
      <div class="pipe-progress">
        <wa-progress-bar value="${p.tickets.progress}" label="${esc(`ความคืบหน้า ${p.name}`)}" class="bar tone-${healthTone(p.health)}"></wa-progress-bar>
        <span class="small">${p.tickets.done}/${p.tickets.total}</span>
      </div>
      ${p.blocker ? `<div class="truncate blocker-text small">ติด: ${esc(p.blocker)}</div>` : ""}
      <div class="pipe-foot">
        <span class="muted small ${p.stale ? "stale-text" : ""}">${todos ? `<span class="waiting-text"><wa-icon name="bell" label="รอคุณ"></wa-icon> ${todos}</span> ` : ""}${updatedLabel(p.daysSinceUpdate)}</span>
        <span class="pipe-move">
          <wa-button size="s" appearance="outlined" data-move-phase="${esc(p.code)}" data-dir="-1" ${i === 0 ? "disabled" : ""} title="ย้ายไปเฟสก่อนหน้า"><wa-icon name="arrow-left"></wa-icon><span class="sr-only">ย้าย ${esc(p.code)} ไปเฟสก่อนหน้า</span></wa-button>
          <wa-button size="s" appearance="outlined" data-move-phase="${esc(p.code)}" data-dir="1" ${i === PHASES.length - 1 ? "disabled" : ""} title="ย้ายไปเฟสถัดไป"><wa-icon name="arrow-right"></wa-icon><span class="sr-only">ย้าย ${esc(p.code)} ไปเฟสถัดไป</span></wa-button>
        </span>
      </div>
    </article>`;
}

async function movePhase(code: string, phase: Phase) {
  const p = ctx.projects().find((x) => x.code === code);
  if (!p || p.phase === phase) return;
  p.phase = phase; // optimistic; the server's project.updated replaces it
  ctx.render();
  await post(`/api/projects/${encodeURIComponent(code)}`, { phase }, "PATCH", `ย้าย ${code} → ${phase}`);
}

let dragging: string | null = null;

function onDragStart(e: DragEvent) {
  const card = (e.target as HTMLElement).closest<HTMLElement>(".pipe-card");
  if (!card) return;
  dragging = card.dataset.dragCode!;
  card.classList.add("is-dragging");
  e.dataTransfer?.setData("text/plain", dragging);
  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
}

function onDragEnd(e: DragEvent) {
  (e.target as HTMLElement).closest?.(".pipe-card")?.classList.remove("is-dragging");
  dragging = null;
  document.querySelectorAll(".pipe-col.drag-over").forEach((el) => el.classList.remove("drag-over"));
}

function onDragOver(e: DragEvent) {
  const col = (e.target as HTMLElement).closest<HTMLElement>("[data-drop-phase]");
  if (!col || !dragging) return;
  e.preventDefault();
  document.querySelectorAll(".pipe-col.drag-over").forEach((el) => el !== col && el.classList.remove("drag-over"));
  col.classList.add("drag-over");
}

function onDrop(e: DragEvent) {
  const col = (e.target as HTMLElement).closest<HTMLElement>("[data-drop-phase]");
  const code = dragging;
  if (!col || !code) return;
  e.preventDefault();
  col.classList.remove("drag-over");
  dragging = null;
  void movePhase(code, col.dataset.dropPhase as Phase);
}

/* ===== Attention Needed ===== */

function renderAttention(projects: Project[]): string {
  const shown = new Set(projects.map((p) => p.code));
  const items = ctx.attention().filter((p) => shown.has(p.code));
  if (!ctx.attention().length) {
    return `
      <div class="panel empty">
        <h2 class="success-text">ไม่มีระบบที่ติดปัญหาหรือนิ่งเกินกำหนด</h2>
        <p class="muted">ทุกระบบเดินหน้าตามแผน (On Track)</p>
      </div>`;
  }
  if (!items.length) return noMatch();
  return `
    <p class="muted small">ระบบที่ Blocked, At Risk, นิ่ง ≥ 7 วัน หรือมี Agent หยุดรอคุณ</p>
    <div class="stack-sm">${items.map(attentionCard).join("")}</div>`;
}

function attentionCard(p: AttentionItem): string {
  const todos = ctx.inbox().byProject[p.code]?.open ?? 0;
  const waiting = ctx.blockingTodo(p.code);
  const cause = p.blocker
    ? `<span class="blocker-text">${esc(p.blocker)}</span>`
    : waiting
      ? `<span class="waiting-text">${esc(waiting)}</span>`
      : p.quotaStopped.length
        ? `<span class="waiting-text">pick-task หยุดเพราะโควตา: ${esc(p.quotaStopped.join(", "))} — ใส่กลับเข้าคิวเมื่อโควตากลับมา</span>`
        : `<span>ยังไม่มีบันทึก Blocker — ควรอัปเดตสถานะล่าสุด</span>`;
  const unblock = p.health !== "On Track" || p.blocker;
  return `
    <wa-card class="attention-card">
      <div class="attention-row">
        <div class="attention-body" data-open-project="${esc(p.code)}">
          <div class="pills">
            ${codeTag(p.code)}
            <a class="link-plain attention-name" href="${projectHref(p.code)}">${esc(p.name)}</a>
            ${p.reasons.map((r) => pill(r === "Blocked" ? "danger" : "warning", r)).join("")}
          </div>
          <div class="small"><span class="muted">สาเหตุ / Blocker: </span>${cause}</div>
          <div class="muted small attention-meta">
            <span>เฟส: <b>${esc(p.phase)}</b></span>
            <span>คืบหน้า: <b>${p.tickets.progress}%</b></span>
            <span>กำหนดส่ง: <b>${shortDate(p.targetDate)}</b></span>
            <span class="${p.stale ? "stale-text" : ""}">${updatedLabel(p.daysSinceUpdate)}</span>
          </div>
        </div>
        <div class="attention-actions">
          ${p.quotaStopped.map((ref) => requeueButton(ref, `ใส่ ${ref} กลับเข้าคิว`)).join("")}
          ${todos ? `<wa-button size="s" appearance="outlined" href="#/inbox"><wa-icon slot="start" name="bell"></wa-icon>ดู todo ${todos}</wa-button>` : ""}
          <wa-button size="s" appearance="outlined" data-checkin="${esc(p.code)}">บันทึก Check-in วันนี้</wa-button>
          ${unblock ? `<wa-button size="s" variant="brand" appearance="filled" data-unblock="${esc(p.code)}">ปลดล็อกเป็น On Track</wa-button>` : ""}
        </div>
      </div>
    </wa-card>`;
}

/* ===== Roadmap Timeline ===== */

const DAY_MS = 24 * 60 * 60 * 1000;
const toDay = (iso: string) => Date.parse(iso.slice(0, 10) + "T00:00:00Z");

function renderRoadmap(projects: Project[]): string {
  if (!projects.length) return noMatch();
  const today = toDay(new Date().toISOString());
  const rows = projects.map((p) => {
    const start = toDay(p.startDate ?? p.createdAt);
    const end = p.targetDate ? toDay(p.targetDate) : null;
    return { p, start, end: Math.max(end ?? today, start + DAY_MS) };
  });
  // Whole months around every bar and today.
  const lo = new Date(Math.min(today, ...rows.map((r) => r.start)));
  const hi = new Date(Math.max(today + 14 * DAY_MS, ...rows.map((r) => r.end)));
  const min = Date.UTC(lo.getUTCFullYear(), lo.getUTCMonth(), 1);
  const max = Date.UTC(hi.getUTCFullYear(), hi.getUTCMonth() + 1, 1);
  const pct = (t: number) => ((t - min) / (max - min)) * 100;
  const months: { label: string; left: number }[] = [];
  for (let d = new Date(min); d.getTime() < max; d.setUTCMonth(d.getUTCMonth() + 1)) {
    months.push({ label: `${THAI_MONTHS[d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`, left: pct(d.getTime()) });
  }
  const todayLeft = pct(today);
  return `
    <div class="panel roadmap">
      <div class="roadmap-head">
        <div>
          <h3>Roadmap Timeline</h3>
          <p class="muted small">แถบตามวันเริ่ม – กำหนดส่ง · เส้นประคือวันนี้ (${shortDate(new Date(today).toISOString().slice(0, 10))})</p>
        </div>
        <div class="pills small">
          ${pill("success", "On Track", { dot: true })}${pill("warning", "At Risk", { dot: true })}${pill("danger", "Blocked", { dot: true })}
        </div>
      </div>
      <div class="roadmap-scroll">
        <div class="roadmap-grid">
          <div class="roadmap-label muted small">ระบบ</div>
          <div class="roadmap-track roadmap-months" aria-hidden="true">
            ${months.map((m) => `<span style="left:${m.left}%">${m.label}</span>`).join("")}
          </div>
          ${rows
            .map(({ p, start, end }) => {
              const shipped = p.phase === "Deployed / Live" || p.phase === "Maintenance / On Hold";
              const late = !shipped && p.targetDate && toDay(p.targetDate) < today && p.tickets.progress < 100;
              const noTarget = !p.targetDate;
              const title = `${p.code}: ${shortDate(p.startDate ?? p.createdAt.slice(0, 10))} – ${noTarget ? "ไม่มีกำหนดส่ง" : shortDate(p.targetDate)} · ${p.tickets.progress}%`;
              return `
                <div class="roadmap-label" data-open-project="${esc(p.code)}">
                  <div class="row-title">${codeTag(p.code)}<a class="link-plain truncate" href="${projectHref(p.code)}">${esc(p.name)}</a></div>
                  <div class="muted small">${esc(p.phase)} · ส่ง ${shortDate(p.targetDate)}${late ? ' · <span class="blocker-text">เลยกำหนด</span>' : ""}</div>
                </div>
                <div class="roadmap-track" data-open-project="${esc(p.code)}">
                  <span class="roadmap-today" style="left:${todayLeft}%" aria-hidden="true"></span>
                  <div class="roadmap-bar tone-${healthTone(p.health)} ${noTarget ? "no-target" : ""}" title="${esc(title)}"
                    style="left:${pct(start)}%; width:${Math.max(pct(end) - pct(start), 1.5)}%">
                    <span class="roadmap-fill" style="width:${p.tickets.progress}%"></span>
                    <span class="roadmap-text">${p.tickets.progress}%</span>
                    <span class="sr-only">${esc(title)}</span>
                  </div>
                </div>`;
            })
            .join("")}
        </div>
      </div>
    </div>`;
}

/* ===== Actions ===== */

async function post(path: string, body: unknown, method = "POST", message?: string) {
  try {
    await api(path, { method, body });
    if (message) ctx.toast(message, "success");
  } catch (err) {
    ctx.toast(err instanceof Error ? err.message : String(err), "danger");
  }
  ctx.reload();
}

function onClick(e: MouseEvent) {
  const target = e.target as HTMLElement;
  const kpi = target.closest<HTMLElement>("[data-kpi]");
  if (kpi) return onKpi(kpi);
  const layout = target.closest<HTMLElement>("[data-layout]");
  if (layout) {
    state.layout = layout.dataset.layout as Layout;
    localStorage.setItem(LAYOUT_KEY, state.layout);
    return ctx.render();
  }
  if (target.closest("[data-filter-clear]")) {
    state.filter = {};
    const view = currentViewId();
    if (view) writeHash(view);
    return ctx.render();
  }
  const move = target.closest<HTMLElement>("[data-move-phase]");
  if (move) {
    if (move.hasAttribute("disabled")) return;
    const p = ctx.projects().find((x) => x.code === move.dataset.movePhase);
    const next = p && PHASES[PHASES.indexOf(p.phase) + Number(move.dataset.dir)];
    if (p && next) void movePhase(p.code, next);
    return;
  }
  const checkin = target.closest<HTMLElement>("[data-checkin]");
  if (checkin) {
    const code = checkin.dataset.checkin!;
    return void post(`/api/projects/${encodeURIComponent(code)}/checkin`, {}, "POST", `บันทึก Check-in ของ ${code} แล้ว`);
  }
  const unblock = target.closest<HTMLElement>("[data-unblock]");
  if (unblock) {
    const code = unblock.dataset.unblock!;
    return void post(`/api/projects/${encodeURIComponent(code)}/unblock`, {}, "POST", `${code} กลับมาเป็น On Track แล้ว`);
  }
  const open = target.closest<HTMLElement>("[data-open-project]");
  if (open && !target.closest("a, button, wa-button")) location.hash = projectHref(open.dataset.openProject!);
}

function onKeydown(e: KeyboardEvent) {
  const card = (e.target as HTMLElement).closest<HTMLElement>(".pipe-card");
  if (!card || e.target !== card) return;
  if (e.key === "Enter") location.hash = projectHref(card.dataset.openProject!);
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    const p = ctx.projects().find((x) => x.code === card.dataset.dragCode);
    const next = p && PHASES[PHASES.indexOf(p.phase) + (e.key === "ArrowLeft" ? -1 : 1)];
    if (p && next) void movePhase(p.code, next).then(() => focusCard(p.code));
  }
}

function focusCard(code: string) {
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`.pipe-card[data-drag-code="${CSS.escape(code)}"]`)?.focus());
}
