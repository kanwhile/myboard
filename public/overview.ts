import { keepTicket, viewQuery } from "./ticket-route.ts";
import { HEALTHS, PHASES, matchesFilter, type Phase, type Project, type ProjectFilter } from "../src/core/domain.ts";
import { api, codeTag, esc, projectHref, shortDate, updatedLabel } from "./format.ts";
import { fromOptionValue, optionValue, pill } from "./kit.ts";
import { requeueButton } from "./queue.ts";

/**
 * Attention Needed (ต้องโฟกัส): the number strip, search + filters and the
 * ระบบ that need the owner. Filtering uses Board Core's own rule
 * (`matchesFilter`) on live state. The ระบบ views (การ์ด / ตาราง, Phase
 * Pipeline, Roadmap) live in systems.ts.
 */

export type AttentionItem = Project & { reasons: string[]; quotaStopped: string[] };

export type OverviewContext = {
  render(): void;
  toast(message: string, variant?: "success" | "danger"): void;
  projects(): Project[];
  loadError(): string;
  attention(): AttentionItem[];
  inbox(): { open: number; blocking: number; byProject: Record<string, { open: number; blocking: number }> };
  /** Title of the first todo an Agent is blocked on in this ระบบ, if any. */
  blockingTodo(code: string): string | null;
  /** Re-read ระบบ and Attention after a write (live updates also arrive). */
  reload(): void;
};

const state = {
  filter: {} as ProjectFilter,
};

let ctx: OverviewContext;

export const overviewViews = {
  attention: {
    id: "attention",
    label: "ต้องโฟกัส",
    render: () => withControls("attention", renderAttention),
    badge: () => ctx.attention().length,
  },
};

type ViewId = keyof typeof overviewViews;

export function initOverview(context: OverviewContext) {
  ctx = context;
  const main = document.getElementById("mainView")!;
  main.addEventListener("click", onClick);
  main.addEventListener("input", onFilterInput);
  main.addEventListener("change", onFilterInput);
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
      ${renderKpis()}
      ${renderFilterBar()}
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
    { id: "all", title: "ระบบทั้งหมด", value: projects.length, sub: "ระบบที่อยู่ในการดูแล", accent: "var(--primary)", href: "#/overview?" },
    {
      id: "building",
      title: "กำลังพัฒนา / UAT",
      value: building.length,
      sub: `Tickets ${tickets.total} · ทำอยู่ ${tickets.active} · รอทำ ${tickets.queued}`,
      accent: "var(--info)",
      href: "#/pipeline?",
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
    { id: "live", title: "ออนไลน์แล้ว (Live)", value: live, sub: "ส่งมอบขึ้น Production แล้ว", accent: "var(--success)", href: `#/overview?${new URLSearchParams({ phase: "Deployed / Live" })}` },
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

/**
 * A number clears the filters of the view it opens; the link does the routing.
 * The ระบบ views (systems.ts) take their filters from the link's `?query`.
 */
function onKpi(link: HTMLElement) {
  if (link.dataset.kpi === "attention") state.filter = {};
  // Already on that view: no hashchange will fire, so render here.
  if (link.getAttribute("href") === location.hash) ctx.render();
}

/* ===== ค้นหา + กรอง ===== */

const ALL = "__all";

function renderFilterBar(): string {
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
  out.innerHTML = renderAttention(filtered());
}

function noMatch() {
  return `<div class="panel empty-sm muted">ไม่พบระบบที่ตรงกับการค้นหา / ตัวกรอง</div>`;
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
  if (target.closest("[data-filter-clear]")) {
    state.filter = {};
    const view = currentViewId();
    if (view) writeHash(view);
    return ctx.render();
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
