import type { PublishedChange } from "../src/core/changes.ts";
import {
  TICKET_TYPES,
  compareBoardOrder,
  nextRelease,
  parseRelease,
  type Project,
  type QueueView,
  type Sprint,
  type Ticket,
  type TicketStatus,
} from "../src/core/domain.ts";
import { STATUS_LABEL, api, errorText, esc, latestOnly, shortDate } from "./format.ts";
import { avatar, fromOptionValue, hl, meaningPill, optionValue, pageHead, pill, toast, type Tone } from "./kit.ts";
import { kindOf } from "./drawer.ts";
import { pickTicket } from "./queue.ts";
import { keepTicket, viewQuery } from "./ticket-route.ts";

/**
 * หน้า Sprint (Sprint Board spec "หน้าเว็บ"): four sub-tabs over every ระบบ's
 * Tickets, under one set of filters (Sprint · ระบบ · Type · Assignee) kept in
 * the route's `?query`:
 *
 * - `#/sprint` Sprint Board: a Kanban of all seven statuses.
 * - `#/sprint/current` Current Sprint: the same board for the active Sprint, and managing Sprints.
 * - `#/sprint/uat` UAT Release: Tickets grouped by รอบ UAT, newest first; move many at once.
 * - `#/sprint/queue` Agent Queue: queued Tickets grouped by Assignee, in queue order.
 *
 * The board filters and orders (`GET /api/tickets`, `GET /api/queue`); this page only draws.
 */

export type SprintContext = {
  render(): void;
  /** Re-render for a pushed change; waits while the owner is typing or dragging. */
  liveRender(): void;
  projects(): Project[];
  /** The view the route shows. */
  currentViewId(): string;
};

type ViewId = "sprint" | "sprint/current" | "sprint/uat" | "sprint/queue";
const VIEW_IDS: readonly ViewId[] = ["sprint", "sprint/current", "sprint/uat", "sprint/queue"];

type Filter = { sprint?: string; project?: string; type?: string; assignee?: string };
const FILTER_KEYS = ["sprint", "project", "type", "assignee"] as const;

/** Sprint Board columns: Backlog = draft, Ready = queued (no new statuses). */
const COLUMNS: { status: TicketStatus; label: string }[] = [
  { status: "draft", label: "Backlog" },
  { status: "queued", label: "Ready" },
  { status: "in-progress", label: STATUS_LABEL["in-progress"] },
  { status: "unclear", label: STATUS_LABEL.unclear },
  { status: "in-review", label: STATUS_LABEL["in-review"] },
  { status: "on-staging", label: STATUS_LABEL["on-staging"] },
  { status: "done", label: STATUS_LABEL.done },
];

/** Done Tickets shown before "ดูทั้งหมด": the latest to reach done. */
const DONE_SHOWN = 20;
const ALL = "__all";
const NONE = "none";

const state = {
  filter: {} as Filter,
  /** The query the shown data was loaded for; a new one triggers a load. */
  key: null as string | null,
  loading: false,
  error: "",
  /** Tickets matching the filters, in board order. */
  tickets: [] as Ticket[],
  /** Every Ticket (Assignee choices, existing release labels). */
  all: [] as Ticket[],
  sprints: [] as Sprint[],
  current: null as Sprint | null,
  queued: [] as QueueView["queued"],
  doneOpen: false,
  /** Refs ticked on the UAT Release table. */
  picked: new Set<string>(),
};

let ctx: SprintContext;

const view = (id: ViewId, label: string) => ({ id, label, render: () => renderSprintPage(id) });

export const sprintViews = [
  view("sprint", "Sprint Board"),
  view("sprint/current", "Current Sprint"),
  view("sprint/uat", "UAT Release"),
  view("sprint/queue", "Agent Queue"),
];

export function initSprint(context: SprintContext) {
  ctx = context;
  const main = document.getElementById("mainView")!;
  main.addEventListener("click", onClick);
  main.addEventListener("change", onChange);
  main.addEventListener("dragover", onDragOver);
  main.addEventListener("dragleave", onDragLeave);
  main.addEventListener("drop", onDrop);
  main.addEventListener("dragstart", onDragStart);
}

const onSprintPage = () => (VIEW_IDS as readonly string[]).includes(ctx.currentViewId());

/** Ticket, PR and Sprint changes all show here; refetch once. */
let refetch: ReturnType<typeof setTimeout> | undefined;
export function onSprintChange(change: PublishedChange) {
  if (!/^(ticket|pr|sprint|project)\./.test(change.type) || state.key === null) return;
  // Not on the page: load afresh on the next visit.
  if (!onSprintPage()) return void (state.key = null);
  clearTimeout(refetch);
  refetch = setTimeout(() => load(true), 60);
}

export function resyncSprint() {
  if (state.key !== null) void load(true);
}

/* ===== Data ===== */

/** What `GET /api/tickets` is asked for on this view. */
function queryFor(id: ViewId): string {
  const params = new URLSearchParams();
  for (const k of FILTER_KEYS) {
    const v = state.filter[k];
    if (v) params.set(k, v);
  }
  if (id === "sprint/current") params.set("sprint", "current");
  return params.toString();
}

const beginLoad = latestOnly();

async function load(live = false) {
  const id = (onSprintPage() ? ctx.currentViewId() : "sprint") as ViewId;
  const key = queryFor(id);
  state.key = key;
  state.loading = true;
  const newest = beginLoad();
  try {
    const [filtered, all, sprints, queue] = await Promise.all([
      api<{ tickets: Ticket[] }>(`/api/tickets${key ? `?${key}` : ""}`),
      api<{ tickets: Ticket[] }>("/api/tickets"),
      api<{ sprints: Sprint[]; current: Sprint | null }>("/api/sprints"),
      api<QueueView>("/api/queue"),
    ]);
    if (!newest()) return;
    Object.assign(state, { tickets: filtered.tickets, all: all.tickets, sprints: sprints.sprints, current: sprints.current, queued: queue.queued, error: "" });
    const known = new Set(filtered.tickets.map((t) => t.ref));
    for (const ref of state.picked) if (!known.has(ref)) state.picked.delete(ref);
  } catch (err) {
    if (!newest()) return;
    state.error = errorText(err);
  }
  state.loading = false;
  if (!onSprintPage()) return;
  if (live) ctx.liveRender();
  else ctx.render();
}

/* ===== Filters in the route: #/sprint?sprint=3&project=POS&type=Bug&assignee=… ===== */

function readHash() {
  const params = viewQuery(location.hash);
  const f: Filter = {};
  for (const k of FILTER_KEYS) {
    const v = params?.get(k)?.trim();
    if (v) f[k] = v;
  }
  state.filter = f;
}

function writeHash(id: ViewId) {
  const params = new URLSearchParams();
  for (const k of FILTER_KEYS) {
    const v = state.filter[k];
    if (v) params.set(k, v);
  }
  const query = params.toString();
  const hash = keepTicket(`#/${id}${query ? `?${query}` : ""}`);
  if (location.hash !== hash) history.replaceState(null, "", hash);
}

/* ===== The page ===== */

function renderSprintPage(id: ViewId): string {
  readHash();
  writeHash(id);
  if (state.key !== queryFor(id)) void load();
  const head = headFor(id);
  let body: string;
  if (state.error) body = `<div class="panel empty"><h2>โหลดหน้า Sprint ไม่สำเร็จ</h2><p class="muted">${esc(state.error)}</p></div>`;
  else if (state.key !== queryFor(id) || (state.loading && !state.all.length && !state.sprints.length))
    body = `<div class="panel empty"><wa-spinner aria-hidden="true"></wa-spinner><p class="muted">กำลังโหลด…</p></div>`;
  else if (id === "sprint") body = renderBoard();
  else if (id === "sprint/current") body = renderCurrent();
  else if (id === "sprint/uat") body = renderUat();
  else body = renderAgentQueue();
  return `
    <div class="page sprint-page" data-sprint-view="${id}">
      ${head}
      ${renderFilters(id)}
      ${body}
    </div>`;
}

function headFor(id: ViewId): string {
  const n = state.tickets.length;
  if (id === "sprint/current") {
    const s = state.current;
    return pageHead({
      eyebrow: `Current Sprint${s ? ` · ${shortDate(s.start)} – ${shortDate(s.end)}` : ""}`,
      title: s ? `${hl("sun", s.name)} มี ${n} Ticket` : "ยังไม่มี Sprint ปัจจุบัน",
      size: "m",
    });
  }
  if (id === "sprint/uat") {
    const rounds = new Set(state.tickets.map((t) => t.uatRelease).filter(Boolean)).size;
    return pageHead({ eyebrow: "UAT Release", title: `${rounds} รอบ UAT · ${state.tickets.filter((t) => t.uatRelease).length} Ticket`, size: "m" });
  }
  if (id === "sprint/queue") {
    return pageHead({ eyebrow: "Agent Queue", title: `${hl("sun", `${queuedHere().length} ใบ`)} รอหยิบ แยกตาม Assignee`, lede: "เรียงตามคิวเดิม ใบที่ถูกบล็อกอยู่ท้ายกลุ่ม", size: "m" });
  }
  return pageHead({ eyebrow: `Sprint Board · ${n} Ticket`, title: "Ticket ทุกระบบ ตามสถานะ", size: "m" });
}

function select(key: (typeof FILTER_KEYS)[number], label: string, value: string | undefined, options: [string, string][], allLabel: string): string {
  return `<wa-select pill size="s" class="sr-label sys-select" label="${esc(label)}" data-sprint-filter="${key}" value="${value ? optionValue(value) : ALL}">
    <wa-option value="${ALL}">${esc(allLabel)}</wa-option>
    ${options.map(([v, l]) => `<wa-option value="${optionValue(v)}">${esc(l)}</wa-option>`).join("")}
  </wa-select>`;
}

function assignees(): string[] {
  return [...new Set(state.all.map((t) => t.by).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

function renderFilters(id: ViewId): string {
  const f = state.filter;
  const sprintOptions: [string, string][] = [[NONE, "ไม่มี Sprint"], ...state.sprints.map((s): [string, string] => [String(s.id), `${s.name}${s.state === "closed" ? " · ปิดแล้ว" : s.state === "active" ? " · ปัจจุบัน" : ""}`])];
  const any = FILTER_KEYS.some((k) => (id === "sprint/current" && k === "sprint" ? false : f[k]));
  return `
    <div class="systems-filters sprint-filters" role="search" aria-label="กรอง Ticket">
      ${id === "sprint/current" ? "" : select("sprint", "Sprint", f.sprint, sprintOptions, "ทุก Sprint")}
      ${select("project", "ระบบ", f.project, ctx.projects().map((p): [string, string] => [p.code, `${p.code} · ${p.name}`]), "ทุกระบบ")}
      ${select("type", "Type", f.type, [[NONE, "ไม่มี Type"], ...TICKET_TYPES.map((t): [string, string] => [t, t])], "ทุก Type")}
      ${select("assignee", "Assignee", f.assignee, [[NONE, "ไม่มี Assignee"], ...assignees().map((a): [string, string] => [a, a])], "ทุก Assignee")}
      ${any ? `<wa-button size="s" appearance="plain" data-sprint-clear>ล้างตัวกรอง</wa-button>` : ""}
    </div>`;
}

/* ===== Sprint Board ===== */

const SEVERITY_TONE: Record<string, Tone> = { Critical: "danger", High: "warning", Medium: "neutral", Low: "neutral" };

function card(t: Ticket, showSprint: boolean): string {
  const waiting = t.blocked && t.status !== "done";
  const cls = ["ticket-card", t.status === "done" ? "is-done-card" : "", t.status === "draft" ? "is-draft" : "", waiting ? "is-blocked" : ""].filter(Boolean).join(" ");
  const pills = [
    t.priority === "P1" && t.status !== "done" ? pill("danger", "P1") : pill("neutral", t.priority),
    t.severity ? pill(SEVERITY_TONE[t.severity] ?? "neutral", t.severity) : "",
    t.type ? pill("sky", t.type) : "",
    showSprint && t.sprint ? pill("draft", t.sprint.name) : "",
    t.uatRelease ? pill("brand", t.uatRelease) : "",
    t.prodRelease ? pill("success", t.prodRelease) : "",
  ].filter(Boolean).join("");
  return `
    <article class="${cls}" draggable="true" data-ref="${esc(t.ref)}" tabindex="0" role="button" aria-label="${esc(`${t.ref} ${t.title}`)}">
      <span class="tk-ref">${esc(t.ref)}</span>
      <span class="tk-title">${esc(t.title)}</span>
      <span class="tk-pills">${pills}</span>
      ${waiting ? `<span class="tk-wait"><wa-icon name="link"></wa-icon> รอ ${esc(t.blockedBy.join(", "))}</span>` : ""}
      ${t.by ? `<span class="tk-by">${avatar(kindOf(t.by), { size: "s", name: t.by })}${esc(t.by)}</span>` : ""}
    </article>`;
}

/** When a Ticket last reached done (its latest move into done). */
const doneAt = (t: Ticket) => [...t.history].reverse().find((e) => e.to === "done")?.at ?? t.updatedAt;

function kanban(tickets: Ticket[], showSprint: boolean): string {
  return `
    <div class="kanban sprint-kanban">
      ${COLUMNS.map((col) => {
        const list = tickets.filter((t) => t.status === col.status);
        let shown = list;
        if (col.status === "done" && !state.doneOpen && list.length > DONE_SHOWN) {
          shown = [...list].sort((a, b) => Date.parse(doneAt(b)) - Date.parse(doneAt(a))).slice(0, DONE_SHOWN).sort(compareBoardOrder);
        }
        const more = list.length - shown.length;
        return `
          <section class="lane" data-sprint-drop="${col.status}" aria-label="${esc(col.label)}">
            <h3>${esc(col.label)} <span class="lane-count">${list.length}</span></h3>
            <div class="lane-list" data-ticket-list>
              ${shown.map((t) => card(t, showSprint)).join("")}
              ${more > 0 ? `<wa-button size="s" appearance="plain" class="lane-more" data-sprint-done-all>ดูทั้งหมด (+${more})</wa-button>` : ""}
            </div>
          </section>`;
      }).join("")}
    </div>`;
}

function renderBoard(): string {
  if (!state.tickets.length) return `<div class="panel empty-sm muted">ไม่มี Ticket ที่ตรงกับตัวกรอง</div>`;
  return kanban(state.tickets, state.filter.sprint === undefined);
}

/* ===== Current Sprint + managing Sprints ===== */

const SPRINT_STATE: Record<Sprint["state"], [Tone, string]> = { planned: ["neutral", "วางแผน"], active: ["success", "ปัจจุบัน"], closed: ["draft", "ปิดแล้ว"] };

function renderCurrent(): string {
  const open = state.sprints.filter((s) => s.state !== "closed");
  const rows = open
    .map((s) => {
      const [tone, label] = SPRINT_STATE[s.state];
      const actions = [
        `<wa-button size="s" appearance="plain" data-sprint-rename="${s.id}">แก้ชื่อ</wa-button>`,
        s.state === "planned" && !state.current ? `<wa-button size="s" appearance="outlined" data-sprint-start="${s.id}"><wa-icon slot="start" name="play"></wa-icon>เริ่ม</wa-button>` : "",
        s.state === "active" ? `<wa-button size="s" appearance="outlined" data-sprint-close="${s.id}"><wa-icon slot="start" name="check"></wa-icon>ปิด Sprint</wa-button>` : "",
      ].join("");
      return `<div class="queue-row is-slim sprint-row">${pill(tone, label)}<b>${esc(s.name)}</b><span class="muted small">${shortDate(s.start)} – ${shortDate(s.end)}</span><span class="spacer"></span>${actions}</div>`;
    })
    .join("");
  const manage = `
    <section class="stack-sm" aria-label="จัดการ Sprint">
      <div class="row"><h3 class="queue-group">Sprint ที่ยังไม่ปิด · ${open.length}</h3><span class="spacer"></span>
        <wa-button size="s" appearance="outlined" data-sprint-new><wa-icon slot="start" name="plus"></wa-icon>สร้าง Sprint</wa-button></div>
      ${rows ? `<div class="panel queue-list">${rows}</div>` : `<div class="panel empty-sm muted">ยังไม่มี Sprint — กด "สร้าง Sprint"</div>`}
    </section>`;
  const board = state.current
    ? state.tickets.length
      ? kanban(state.tickets, false)
      : `<div class="panel empty-sm muted">ยังไม่มี Ticket ใน ${esc(state.current.name)}${hasFilter() ? " ที่ตรงกับตัวกรอง" : ""} — ตั้ง Sprint ได้ในแท็บข้อมูลของ Ticket</div>`
    : `<div class="panel empty-sm muted">ยังไม่มี Sprint ปัจจุบัน — เริ่ม Sprint จากรายการด้านล่าง</div>`;
  return `${board}${manage}`;
}

function hasFilter() {
  return FILTER_KEYS.some((k) => k !== "sprint" && state.filter[k]);
}

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * A kit dialog with a form. `read` returns the answer, or throws an Error whose
 * message is shown in the dialog (the board's refusal); resolves null when cancelled.
 */
function formDialog<T>(label: string, inner: string, okLabel: string, read: (dialog: HTMLElement) => Promise<T>): Promise<T | null> {
  const dialog = document.createElement("wa-dialog") as HTMLElement & { open: boolean };
  dialog.setAttribute("label", label);
  dialog.style.setProperty("--width", "480px");
  dialog.innerHTML = `
    <form class="form" data-dialog-form>${inner}<wa-callout variant="danger" size="s" role="alert" hidden data-dialog-error></wa-callout></form>
    <wa-button slot="footer" appearance="outlined" data-dialog="close">ยกเลิก</wa-button>
    <wa-button slot="footer" variant="brand" data-dialog-ok>${esc(okLabel)}</wa-button>`;
  document.body.append(dialog);
  return new Promise((resolve) => {
    let answer: T | null = null;
    const ok = dialog.querySelector<HTMLElement & { loading: boolean }>("[data-dialog-ok]")!;
    const error = dialog.querySelector<HTMLElement>("[data-dialog-error]")!;
    const confirm = async () => {
      ok.loading = true;
      try {
        answer = await read(dialog);
        dialog.open = false;
      } catch (err) {
        error.textContent = errorText(err);
        error.hidden = false;
      } finally {
        ok.loading = false;
      }
    };
    dialog.querySelector("form")!.addEventListener("submit", (e) => (e.preventDefault(), void confirm()));
    ok.addEventListener("click", () => void confirm());
    dialog.addEventListener("wa-after-hide", (e) => {
      if (e.target !== dialog) return;
      dialog.remove();
      resolve(answer);
    });
    requestAnimationFrame(() => (dialog.open = true));
  });
}

const valueOf = (root: HTMLElement, name: string) => ((root.querySelector(`[name="${name}"]`) as unknown as { value: string } | null)?.value ?? "").trim();

async function newSprint() {
  const last = [...state.sprints].sort((a, b) => a.end.localeCompare(b.end)).at(-1);
  const start = last && last.end >= today() ? addDays(last.end, 1) : today();
  const sprint = await formDialog(
    "สร้าง Sprint",
    `<div class="grid-2">
       <wa-input name="start" type="date" label="เริ่ม" value="${start}" required></wa-input>
       <wa-input name="end" type="date" label="จบ" value="${addDays(start, 6)}" required></wa-input>
     </div>
     <wa-input name="name" label="ชื่อ (เว้นว่าง = Sprint N (วันที่))" placeholder="Sprint N (d–d MMM)"></wa-input>`,
    "สร้าง",
    async (d) => {
      const name = valueOf(d, "name");
      return (await api<{ sprint: Sprint }>("/api/sprints", { body: { start: valueOf(d, "start"), end: valueOf(d, "end"), ...(name ? { name } : {}) } })).sprint;
    },
  );
  if (sprint) {
    toast(`สร้าง ${sprint.name} แล้ว`, "success");
    void load();
  }
}

async function renameSprint(id: string) {
  const s = state.sprints.find((x) => String(x.id) === id);
  if (!s) return;
  const sprint = await formDialog(
    `แก้ ${s.name}`,
    `<wa-input name="name" label="ชื่อ" value="${esc(s.name)}" required></wa-input>
     <div class="grid-2">
       <wa-input name="start" type="date" label="เริ่ม" value="${s.start}" required></wa-input>
       <wa-input name="end" type="date" label="จบ" value="${s.end}" required></wa-input>
     </div>`,
    "บันทึก",
    async (d) => (await api<{ sprint: Sprint }>(`/api/sprints/${s.id}`, { method: "PATCH", body: { name: valueOf(d, "name"), start: valueOf(d, "start"), end: valueOf(d, "end") } })).sprint,
  );
  if (sprint) {
    toast(`บันทึก ${sprint.name} แล้ว`, "success");
    void load();
  }
}

async function startSprint(id: string) {
  try {
    const { sprint } = await api<{ sprint: Sprint }>(`/api/sprints/${encodeURIComponent(id)}/start`, { body: {} });
    toast(`เริ่ม ${sprint.name} แล้ว`, "success");
  } catch (err) {
    toast(errorText(err), "danger");
  }
  void load();
}

/** Close the current Sprint: unfinished Tickets go to the Sprint the owner picks, or leave the Sprint. */
async function closeSprint(id: string) {
  const s = state.sprints.find((x) => String(x.id) === id);
  if (!s) return;
  const unfinished = state.all.filter((t) => t.sprint?.id === s.id && t.status !== "done").length;
  const targets = state.sprints.filter((x) => x.state !== "closed" && x.id !== s.id);
  const result = await formDialog(
    `ปิด ${s.name}`,
    `<p class="small">Ticket ที่เสร็จแล้วอยู่กับ ${esc(s.name)} ต่อ · ที่ยังไม่เสร็จ ${unfinished} ใบ ย้ายไปที่:</p>
     <wa-select name="moveTo" label="ย้าย Ticket ที่ยังไม่เสร็จไป" value="${targets[0] ? targets[0].id : NONE}">
       ${targets.map((x) => `<wa-option value="${x.id}">${esc(x.name)}</wa-option>`).join("")}
       <wa-option value="${NONE}">ถอดออกจาก Sprint</wa-option>
     </wa-select>`,
    "ปิด Sprint",
    async (d) => {
      const to = valueOf(d, "moveTo");
      return api<{ sprint: Sprint; moved: string[] }>(`/api/sprints/${s.id}/close`, { body: { moveTo: to === NONE || !to ? null : Number(to) } });
    },
  );
  if (result) {
    toast(`ปิด ${result.sprint.name} แล้ว${result.moved.length ? ` · ย้าย ${result.moved.length} ใบ` : ""}`, "success");
    void load();
  }
}

/* ===== UAT Release ===== */

/** Newest รอบ first: by date, then N. */
function compareRounds(a: string, b: string): number {
  const ra = parseRelease("uat", a);
  const rb = parseRelease("uat", b);
  if (!ra || !rb) return b.localeCompare(a);
  return rb.date.localeCompare(ra.date) || rb.n - ra.n;
}

function renderUat(): string {
  const withRound = state.tickets.filter((t) => t.uatRelease);
  if (!withRound.length) return `<div class="panel empty-sm muted">ยังไม่มี Ticket ที่มีรอบ UAT${hasFilter() || state.filter.sprint ? " ที่ตรงกับตัวกรอง" : ""} — ตั้งรอบ UAT ได้ในแท็บข้อมูลของ Ticket</div>`;
  const rounds = [...new Set(withRound.map((t) => t.uatRelease!))].sort(compareRounds);
  const picked = [...state.picked];
  const bar = `
    <div class="row sprint-uat-bar">
      <span class="small muted">${picked.length ? `เลือก ${picked.length} ใบ` : "เลือก Ticket เพื่อย้ายไปรอบอื่น"}</span>
      <wa-button size="s" appearance="outlined" data-uat-move ${picked.length ? "" : "disabled"}><wa-icon slot="start" name="arrow-right"></wa-icon>ย้ายไปรอบ…</wa-button>
      ${picked.length ? `<wa-button size="s" appearance="plain" data-uat-unpick>ล้างที่เลือก</wa-button>` : ""}
    </div>`;
  const groups = rounds
    .map((round) => {
      const rows = withRound.filter((t) => t.uatRelease === round);
      const all = rows.every((t) => state.picked.has(t.ref));
      return `
        <section class="stack-sm" aria-label="${esc(round)}">
          <h3 class="queue-group row"><wa-checkbox size="s" data-uat-pick-round="${esc(round)}" ${all ? "checked" : ""}><span class="sr-only">เลือกทั้งรอบ </span></wa-checkbox><span class="mono">${esc(round)}</span> · ${rows.length}</h3>
          <div class="panel sys-table-wrap">
            <table class="sys-table sprint-uat-table">
              <thead><tr><th><span class="sr-only">เลือก</span></th><th>Ref</th><th>ชื่อ</th><th>ระบบ</th><th>สถานะ</th><th>Type</th><th>Severity</th><th>รอบ Prod</th></tr></thead>
              <tbody data-ticket-list>
                ${rows
                  .map(
                    (t) => `
                  <tr data-open-ticket="${esc(t.ref)}" tabindex="0">
                    <td><wa-checkbox size="s" data-uat-pick="${esc(t.ref)}" ${state.picked.has(t.ref) ? "checked" : ""}><span class="sr-only">เลือก ${esc(t.ref)}</span></wa-checkbox></td>
                    <td class="mono">${esc(t.ref)}</td>
                    <td class="sprint-title-cell">${esc(t.title)}</td>
                    <td class="mono small">${esc(t.project)}</td>
                    <td>${statusPill(t.status)}</td>
                    <td>${t.type ? esc(t.type) : '<span class="muted">—</span>'}</td>
                    <td>${t.severity ? pill(SEVERITY_TONE[t.severity] ?? "neutral", t.severity) : '<span class="muted">—</span>'}</td>
                    <td class="mono small">${t.prodRelease ? esc(t.prodRelease) : '<span class="muted">—</span>'}</td>
                  </tr>`,
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </section>`;
    })
    .join("");
  return `${bar}<div class="stack">${groups}</div>`;
}

const STATUS_MEANING: Record<TicketStatus, Parameters<typeof meaningPill>[0]> = {
  draft: "draft",
  queued: "idle",
  "in-progress": "working",
  unclear: "waiting",
  "in-review": "working",
  "on-staging": "working",
  done: "done",
};

function statusPill(s: TicketStatus): string {
  return meaningPill(STATUS_MEANING[s], s === "draft" ? "Backlog" : s === "queued" ? "Ready" : STATUS_LABEL[s]);
}

/** Labels already used, for "รอบใหม่วันนี้". */
export function releaseLabels(tickets: Ticket[], kind: "uat" | "prod"): string[] {
  return tickets.map((t) => (kind === "uat" ? t.uatRelease : t.prodRelease)).filter((x): x is string => !!x);
}

async function moveUat() {
  const refs = [...state.picked];
  if (!refs.length) return;
  const rounds = [...new Set(releaseLabels(state.all, "uat"))].sort(compareRounds);
  const fresh = nextRelease("uat", today(), releaseLabels(state.all, "uat"));
  const moved = await formDialog(
    `ย้าย ${refs.length} ใบไปรอบ UAT`,
    `<p class="small mono">${esc(refs.join(", "))}</p>
     <wa-input name="to" label="รอบ UAT (uat-YYYY.MM.DD-N · เว้นว่าง = ถอดรอบ UAT)" value="${esc(rounds[0] ?? fresh)}" autocomplete="off" class="dw-release-input"></wa-input>
     <div class="row">
       <wa-button size="s" appearance="outlined" data-uat-fresh="${esc(fresh)}">รอบใหม่วันนี้ (${esc(fresh)})</wa-button>
       ${rounds.slice(0, 4).map((r) => `<wa-button size="s" appearance="plain" data-uat-fresh="${esc(r)}">${esc(r)}</wa-button>`).join("")}
     </div>`,
    "ย้าย",
    async (d) => {
      const to = valueOf(d, "to");
      return (await api<{ tickets: Ticket[] }>("/api/uat-releases/move", { body: { refs, to: to || null } })).tickets;
    },
  );
  if (moved) {
    state.picked.clear();
    toast(`ย้าย ${moved.length} ใบแล้ว`, "success");
    void load();
  }
}

// "รอบใหม่วันนี้" and the recent รอบ inside the move dialog fill its input.
document.addEventListener("click", (e) => {
  const fill = (e.target as HTMLElement).closest<HTMLElement>("[data-uat-fresh]");
  const input = fill?.closest("wa-dialog")?.querySelector<HTMLElement & { value: string }>('[name="to"]');
  if (fill && input) input.value = fill.dataset.uatFresh!;
});

/* ===== Agent Queue ===== */

/** Queued Tickets that pass the filters, in queue order. */
function queuedHere(): QueueView["queued"] {
  const shown = new Set(state.tickets.map((t) => t.ref));
  return state.queued.filter((t) => shown.has(t.ref));
}

function renderAgentQueue(): string {
  const queued = queuedHere();
  if (!queued.length) return `<div class="panel empty-sm muted">ไม่มี Ticket ใน Ready${hasFilter() || state.filter.sprint ? " ที่ตรงกับตัวกรอง" : ""}</div>`;
  const names = [...new Set(queued.map((t) => t.by))].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
  return `<div class="stack" data-ticket-list>${names
    .map((name) => {
      const mine = queued.filter((t) => t.by === name);
      const rows = [...mine.filter((t) => !t.blocked), ...mine.filter((t) => t.blocked)];
      return `
        <section class="stack-sm" aria-label="${esc(name || "ไม่มี Assignee")}">
          <h3 class="queue-group row">${name ? `${avatar(kindOf(name), { size: "s", name })}${esc(name)}` : "ไม่มี Assignee"} · ${rows.length}</h3>
          <div class="panel queue-list">
            ${rows
              .map(
                (t, i) => `
              <div class="queue-pos-row${t.blocked ? " is-faded" : ""}" data-open-ticket="${esc(t.ref)}" tabindex="0">
                <span class="pos">${i + 1}</span>
                <div class="queue-pos-main">
                  <b>${esc(t.title)}</b>
                  <div class="small muted"><span class="mono">${esc(t.ref)}</span> · ${esc(t.priority)}${t.severity ? ` · ${esc(t.severity)}` : ""}${t.type ? ` · ${esc(t.type)}` : ""}${t.sprint ? ` · ${esc(t.sprint.name)}` : ""}</div>
                </div>
                ${t.blocked ? meaningPill("blocked", "ถูกบล็อก", { title: `รอ ${t.blockedBy.join(", ")}` }) : ""}
              </div>`,
              )
              .join("")}
          </div>
        </section>`;
    })
    .join("")}</div>`;
}

/* ===== Events ===== */

function currentId(): ViewId | null {
  return (document.querySelector<HTMLElement>("[data-sprint-view]")?.dataset.sprintView as ViewId | undefined) ?? null;
}

function onClick(e: MouseEvent) {
  const target = e.target as HTMLElement;
  if (!currentId()) return;
  // Ticking a row does not open it.
  if (target.closest("[data-uat-pick], [data-uat-pick-round]")) {
    e.stopPropagation();
    return;
  }
  if (target.closest("[data-sprint-clear]")) {
    state.filter = {};
    writeHash(currentId()!);
    return ctx.render();
  }
  if (target.closest("[data-sprint-done-all]")) {
    state.doneOpen = true;
    return ctx.render();
  }
  if (target.closest("[data-sprint-new]")) return void newSprint();
  const rename = target.closest<HTMLElement>("[data-sprint-rename]");
  if (rename) return void renameSprint(rename.dataset.sprintRename!);
  const start = target.closest<HTMLElement>("[data-sprint-start]");
  if (start) return void startSprint(start.dataset.sprintStart!);
  const close = target.closest<HTMLElement>("[data-sprint-close]");
  if (close) return void closeSprint(close.dataset.sprintClose!);
  if (target.closest("[data-uat-move]")) return void moveUat();
  if (target.closest("[data-uat-unpick]")) {
    state.picked.clear();
    return ctx.render();
  }
}

function onChange(e: Event) {
  if (!currentId()) return;
  const el = e.target as HTMLElement & { value: string; checked: boolean };
  const key = el.dataset.sprintFilter as keyof Filter | undefined;
  if (key) {
    const value = el.value === ALL ? undefined : fromOptionValue(el.value);
    if (state.filter[key] === value) return;
    state.filter = { ...state.filter, [key]: value };
    writeHash(currentId()!);
    return ctx.render();
  }
  if (el.dataset.uatPick) {
    if (el.checked) state.picked.add(el.dataset.uatPick);
    else state.picked.delete(el.dataset.uatPick);
    return ctx.render();
  }
  const round = el.dataset.uatPickRound;
  if (round) {
    for (const t of state.tickets.filter((x) => x.uatRelease === round)) {
      if (el.checked) state.picked.add(t.ref);
      else state.picked.delete(t.ref);
    }
    return ctx.render();
  }
}

/* ----- Drag a card to another column: the owner's Kanban rules (as on the ระบบ page) ----- */

let dragging: string | null = null;

function onDragStart(e: DragEvent) {
  const card = (e.target as HTMLElement).closest<HTMLElement>("[data-sprint-view] .ticket-card");
  dragging = card?.dataset.ref ?? null;
}

function onDragOver(e: DragEvent) {
  const col = (e.target as HTMLElement).closest<HTMLElement>("[data-sprint-drop]");
  if (!col || !dragging) return;
  e.preventDefault();
  document.querySelectorAll("[data-sprint-drop].drag-over").forEach((el) => el !== col && el.classList.remove("drag-over"));
  col.classList.add("drag-over");
}

function onDragLeave(e: DragEvent) {
  const col = (e.target as HTMLElement).closest<HTMLElement>("[data-sprint-drop]");
  if (col && !col.contains(e.relatedTarget as Node)) col.classList.remove("drag-over");
}

function onDrop(e: DragEvent) {
  const col = (e.target as HTMLElement).closest<HTMLElement>("[data-sprint-drop]");
  const ref = dragging;
  dragging = null;
  if (!col || !ref) return;
  e.preventDefault();
  col.classList.remove("drag-over");
  const status = col.dataset.sprintDrop as TicketStatus;
  const ticket = state.tickets.find((t) => t.ref === ref);
  if (!ticket || ticket.status === status) return;
  // Ready → กำลังทำ is "หยิบ Ticket นี้": not while blocked, and the /pick-task command to copy.
  if (ticket.status === "queued" && status === "in-progress") {
    if (ticket.blocked) return toast(`${ref} ยังถูกบล็อก — รอ ${ticket.blockedBy.join(", ")} เสร็จก่อน`, "warning");
    void pickTicket(ref).then(() => load());
    return;
  }
  ticket.status = status; // optimistic; the reload below reads the board's answer
  ctx.render();
  void api(`/api/tickets/${encodeURIComponent(ref)}`, { method: "PATCH", body: { status } })
    .then(() => toast(`ย้าย ${ref} → ${COLUMNS.find((c) => c.status === status)!.label}`, "success"))
    .catch((err) => toast(errorText(err), "danger"))
    .finally(() => load());
}
