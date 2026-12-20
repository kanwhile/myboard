import {
  PRIORITIES,
  SEVERITIES,
  TICKET_STATUSES,
  TICKET_TYPES,
  nextRelease,
  type ReleaseKind,
  type Sprint,
  isImageType,
  prNeedsFix,
  type Project,
  type RunLog,
  type Ticket,
  type TicketAttachment,
  type TicketStatus,
} from "../src/core/domain.ts";
import type { AgentKind } from "../src/core/agent-domain.ts";
import type { PublishedChange } from "../src/core/changes.ts";
import { SERVER_MACHINE, type RunPlacement } from "../src/core/machine-domain.ts";
import type { AgentMessage } from "../src/core/messages.ts";
import type { InboxRequest } from "../src/core/request-domain.ts";
import {
  STATUS_LABEL,
  api,
  apiText,
  ago,
  errorText,
  esc,
  projectHref,
  refProject,
  ticketHref,
} from "./format.ts";
import { ask, avatar, fromOptionValue, optionValue, pill, stepBar, toast } from "./kit.ts";
import { createRenderGuard } from "./live.ts";
import { machineLabel } from "./machines.ts";
import { imageMarkdown, linkMarkdown, renderMarkdown } from "./markdown.ts";
import { openNew, projectNotes } from "./notes.ts";
import { draftApproveButton } from "./plans.ts";
import { canRun, ciPill, pickTicket, prPill, requeueButton, runButton, runCommand, runLabel, runTicket, stagingLink } from "./queue.ts";
import { hashWithTicket, hashWithoutTicket, ticketInHash } from "./ticket-route.ts";

/**
 * The Ticket drawer (spec "Ticket drawer"): one `wa-drawer` on the right that
 * any view can open over itself. The Ticket is in the route (ticket-route.ts),
 * so a link opens it, Back closes it and a reload keeps it.
 *
 * Other views open it with `openTicket(ref)`, or by marking an element
 * `data-open-ticket="<ref>"`; a plain click on a Ticket link
 * (`#/p/<code>/<ref>`) opens it over the current view too. J / K and the
 * ↑ ↓ buttons move through the list it was opened from: the refs inside the
 * nearest `[data-ticket-list]` around what was clicked.
 *
 * Talks only to the REST adapter; what may run where is the board's answer
 * (`GET /api/tickets/:ref/run`), not a rule of this page.
 */

export type DrawerContext = {
  /** A Ticket changed through the drawer: let the page under it refetch. */
  changed(ticket: Ticket): void;
};

type Drawer = HTMLElement & { open: boolean };

/** What the run section and the footer call a run (ADR-0006 / 0007). */
type RunPhase = "running" | "stopped" | "lost" | "ended";

const state = {
  /** The ref in the route, or null when the drawer is closed. */
  ref: null as string | null,
  ticket: null as Ticket | null,
  project: null as Project | null,
  /** The load failed (404: no such Ticket). */
  error: "",
  /** Open todos of the Ticket's ระบบ (the ones for this Ticket are shown). */
  todos: [] as InboxRequest[],
  /** The board's answer to "where may it run", for a Ticket that may run. */
  placement: null as RunPlacement | null,
  /** Sprints a Ticket may be put in (the ข้อมูล tab's Sprint picker). */
  sprints: [] as Sprint[],
  /** รอบ UAT / Prod labels already on the board, for "รอบใหม่วันนี้". */
  releases: { uat: [] as string[], prod: [] as string[] },
  /** The refs the drawer was opened from, for J / K. */
  list: [] as string[],
  /** The drawer added a history entry: closing goes Back to it. */
  pushed: false,
};

/** Edit the markdown or see it rendered; reset (null) when another Ticket opens. */
let detailMode: "edit" | "view" | null = null;

let ctx: DrawerContext;
let drawer: Drawer;
let liveRender: () => void;

/* ===== Opening and closing ===== */

/**
 * Open a Ticket in the drawer over the current view (or on its ระบบ page when
 * that is the view). `list` = the refs J / K move through; `from` = the
 * element clicked, whose nearest `[data-ticket-list]` gives the list.
 */
export function openTicket(ref: string, opts: { list?: string[]; from?: Element | null } = {}) {
  const key = ref.toUpperCase();
  const list = opts.list ?? (opts.from ? listAround(opts.from) : null);
  if (list) state.list = list;
  const next = hashWithTicket(location.hash, key, refProject(key));
  if (next === location.hash) return;
  // Moving between Tickets replaces the entry, so Back still lands on the view.
  if (state.ref) location.replace(next);
  else {
    state.pushed = true;
    location.hash = next;
  }
}

/** Close the drawer: back to the view under it. */
export function closeTicket() {
  if (!state.ref) return;
  if (state.pushed) history.back();
  else location.replace(hashWithoutTicket(location.hash));
}

/** The ref of the open Ticket, or null. */
export function openTicketRef(): string | null {
  return ticketInHash(location.hash);
}

/** The refs in the `[data-ticket-list]` around `el`, in order. */
function listAround(el: Element): string[] | null {
  const box = el.closest("[data-ticket-list]");
  if (!box) return null;
  const refs = [...box.querySelectorAll<HTMLElement>("[data-open-ticket], [data-ref], a[href^='#/p/']")]
    .map((x) => x.dataset.openTicket ?? x.dataset.ref ?? ticketInHash(x.getAttribute("href") ?? ""))
    .filter((r): r is string => !!r)
    .map((r) => r.toUpperCase());
  return [...new Set(refs)];
}

/** Follow the route: call on every route change (and render). Repaints only when the Ticket changes. */
export function syncDrawer() {
  const ref = ticketInHash(location.hash);
  if (!ref) {
    state.ref = null;
    state.pushed = false;
    if (drawer.open) drawer.open = false;
    return;
  }
  if (ref !== state.ref) {
    state.ref = ref;
    state.ticket = null;
    state.error = "";
    state.placement = null;
    detailMode = null;
    tab = "overview";
    if (!state.list.includes(ref)) state.list = [];
    paint();
    void load(ref);
  }
  drawer.open = true;
}

/* ===== Data ===== */

let loadSeq = 0;

async function load(ref: string, live = false) {
  const seq = ++loadSeq;
  try {
    const { ticket } = await api<{ ticket: Ticket }>(`/api/tickets/${encodeURIComponent(ref)}`);
    const code = encodeURIComponent(ticket.project);
    const [{ project }, { requests }, placement, { sprints }, { tickets }] = await Promise.all([
      api<{ project: Project }>(`/api/projects/${code}`),
      api<{ requests: InboxRequest[] }>(`/api/requests?status=open&project=${code}`).catch(() => ({ requests: [] })),
      mayRun(ticket) ? api<RunPlacement>(`/api/tickets/${encodeURIComponent(ref)}/run`).catch(() => null) : null,
      api<{ sprints: Sprint[] }>("/api/sprints").catch(() => ({ sprints: [] as Sprint[] })),
      api<{ tickets: Ticket[] }>("/api/tickets").catch(() => ({ tickets: [] as Ticket[] })),
    ]);
    if (seq !== loadSeq || state.ref !== ref) return;
    const releases = {
      uat: tickets.map((x) => x.uatRelease).filter((x): x is string => !!x),
      prod: tickets.map((x) => x.prodRelease).filter((x): x is string => !!x),
    };
    Object.assign(state, { ticket, project, todos: requests, placement, sprints, releases, error: "" });
  } catch (err) {
    if (seq !== loadSeq || state.ref !== ref) return;
    state.error = errorText(err);
  }
  if (live) liveRender();
  else paint();
}

/** Ask the board where it may run only when a run button could show. */
function mayRun(t: Ticket): boolean {
  return t.status === "queued" || t.status === "in-progress" || (t.status === "in-review" && prNeedsFix(t));
}

async function patchTicket(ref: string, patch: Record<string, unknown>, message?: string) {
  try {
    const { ticket } = await api<{ ticket: Ticket }>(`/api/tickets/${encodeURIComponent(ref)}`, { method: "PATCH", body: patch });
    if (message) toast(message, "success");
    ctx.changed(ticket);
  } catch (err) {
    toast(errorText(err), "danger");
  }
  if (state.ref === ref) await load(ref);
}

/** Set the status by hand; ต้องทำ → กำลังทำ is "หยิบ Ticket นี้", as on the board. */
function setStatus(t: Ticket, status: TicketStatus) {
  if (t.status === status) return;
  if (t.status === "queued" && status === "in-progress") {
    if (t.blocked) {
      toast(`${t.ref} ยังถูกบล็อก — รอ ${t.blockedBy.join(", ")} เสร็จก่อน`, "warning");
      return paint();
    }
    return void pickTicket(t.ref);
  }
  void patchTicket(t.ref, { status }, `${t.ref} → ${STATUS_LABEL[status]}`);
}

/* ===== Live updates ===== */

let refetch: ReturnType<typeof setTimeout> | undefined;

/** Ticket, PR, todo, note and machine changes can all show in the drawer; refetch the open Ticket once. */
export function onDrawerChange(change: PublishedChange) {
  if (!state.ref || !/^(ticket|pr|todo|note|machine)\./.test(change.type)) return;
  clearTimeout(refetch);
  refetch = setTimeout(() => state.ref && load(state.ref, true), 60);
}

export function resyncDrawer() {
  if (state.ref) void load(state.ref, true);
}

/** Something outside the drawer changed this Ticket (a pick, a run, a requeue). */
export function refreshDrawer(ref?: string) {
  if (state.ref && (!ref || ref === state.ref)) void load(state.ref);
}

/* ===== Rendering ===== */

function paint() {
  const ref = state.ref;
  if (!ref) return;
  drawer.setAttribute("label", ref);
  drawer.innerHTML = content(ref);
  markKanban(ref);
}

/** The open Ticket's card on the Kanban is marked; the page under the drawer stays as it is. */
function markKanban(ref: string | null) {
  document.querySelectorAll<HTMLElement>(".ticket-card").forEach((card) => card.classList.toggle("is-active", card.dataset.ref === ref));
}

function content(ref: string): string {
  const t = state.ticket;
  if (state.error && !t) {
    return `${head(ref, null)}
      <div class="dw-body"><div class="empty"><h2>เปิด Ticket ${esc(ref)} ไม่ได้</h2><p class="muted">${esc(state.error)}</p></div></div>`;
  }
  if (!t || t.ref !== ref) {
    return `${head(ref, null)}
      <div class="dw-body"><div class="empty"><wa-spinner aria-hidden="true"></wa-spinner><p class="muted">กำลังโหลด ${esc(ref)}…</p></div></div>`;
  }
  detailMode ??= t.detail ? "view" : "edit"; // read what is written; write straight away when empty
  return `${head(ref, state.project)}${body(t)}<div slot="footer" class="dw-foot">${footer(t)}</div>`;
}

/** ระบบ › ref, ↑ ↓, copy link, close. */
function head(ref: string, p: Project | null): string {
  const i = listFor(ref).indexOf(ref);
  const step = (dir: -1 | 1, icon: string, label: string) => {
    const target = i < 0 ? undefined : state.list[i + dir];
    return `<wa-button size="s" appearance="plain" data-dw-step="${dir}" ${target ? "" : "disabled"} title="${label}">
        <wa-icon name="${icon}" label="${label}"></wa-icon></wa-button>`;
  };
  const code = p?.code ?? refProject(ref);
  return `
    <div class="dw-head">
      <nav class="dw-crumb small" aria-label="ตำแหน่ง">
        <a href="${projectHref(code)}">${esc(p?.name ?? code)}</a><span aria-hidden="true">›</span><b class="mono">${esc(ref)}</b>
      </nav>
      ${step(-1, "arrow-up", "Ticket ก่อนหน้า (K)")}
      ${step(1, "arrow-down", "Ticket ถัดไป (J)")}
      <wa-copy-button value="${esc(location.href)}" copy-label="คัดลอกลิงก์ Ticket" success-label="คัดลอกลิงก์แล้ว"><wa-icon slot="copy-icon" name="link"></wa-icon></wa-copy-button>
      <wa-button size="s" appearance="plain" data-close-ticket><wa-icon name="xmark" label="ปิด Ticket (Esc)"></wa-icon></wa-button>
    </div>`;
}

/** The drawer's tabs; ภาพรวม again whenever another Ticket opens. */
type DrawerTab = "overview" | "detail" | "info" | "history";
let tab: DrawerTab = "overview";

function body(t: Ticket): string {
  const phase = runPhase(t);
  const strip = [
    t.by ? `${avatar(kindOf(t.by), { size: "s", name: t.by })}<span>${esc(t.by)}</span>` : none("ยังไม่มีคนหยิบ"),
    t.branch ? `<code>${esc(t.branch)}</code>` : "",
    t.pr ? prPill(t.pr) + ciPill(t.ci) : "",
    phase ? PHASE_PILL[phase] : "",
  ]
    .filter(Boolean)
    .map((part) => `<span class="dw-strip-part">${part}</span>`)
    .join("");
  const overview = `${alerts(t)}${t.step || t.status === "in-progress" ? section("ขั้นตอน pick-task", stepBar(t)) : ""}${runSection(t)}${acSection(t)}`;
  const next = actions(t);
  const panel = (name: DrawerTab, inner: string) => `<wa-tab-panel name="${name}"><div class="dw-panel">${inner}</div></wa-tab-panel>`;
  return `
    <div class="dw-hero">
      <div class="dw-pills">
        <wa-select size="s" pill class="dw-status st-${t.status} sr-label" label="สถานะ (เปลี่ยนเอง)" data-tfield="status" value="${optionValue(t.status)}">
          <span slot="start" class="dot" aria-hidden="true"></span>
          ${options(TICKET_STATUSES, (s) => STATUS_LABEL[s as TicketStatus])}
        </wa-select>
        ${t.blocked && t.status !== "done" ? pill("danger", "ถูกบล็อก", { icon: "link" }) : ""}
        ${t.status === "draft" ? pill("draft", "อยู่ในแผน รอตรวจ") : ""}
        ${t.quotaStop ? pill("warning", "หยุดเพราะโควตา", { icon: "gauge" }) : ""}
        <span class="dw-pri">${esc(t.priority)}</span>
      </div>
      <wa-textarea class="dw-title-input sr-label" label="ชื่อ Ticket" data-tfield="title" rows="1" resize="auto" value="${esc(t.title)}"></wa-textarea>
      <div class="dw-strip small">${strip}</div>
      ${next.trim() ? `<div class="dw-actions dw-next">${next}</div>` : ""}
    </div>
    <wa-tab-group class="dw-tabs" active="${tab}" data-dw-tabs>
      <wa-tab slot="nav" panel="overview">ภาพรวม</wa-tab>
      <wa-tab slot="nav" panel="detail">รายละเอียด</wa-tab>
      <wa-tab slot="nav" panel="info">ข้อมูล</wa-tab>
      <wa-tab slot="nav" panel="history">ประวัติ</wa-tab>
      ${panel("overview", overview)}
      ${panel("detail", `${renderDetail(t)}${renderAttachments(t)}`)}
      ${panel(
        "info",
        `${infoList(t)}
        <div class="dw-delete">
          <wa-button size="s" appearance="plain" variant="danger" data-dw-delete><wa-icon slot="start" name="trash"></wa-icon>ลบ Ticket</wa-button>
        </div>`,
      )}
      ${panel("history", `${t.sections.length ? section("ที่ Agent เขียนกลับ", renderSections(t), String(t.sections.length)) : ""}${section("สถานะ", historyList(t))}`)}
    </wa-tab-group>`;
}

function section(title: string, inner: string, count = ""): string {
  return `<section class="dw-sec"><h4>${title}${count ? ` <span class="dw-count">${count}</span>` : ""}</h4>${inner}</section>`;
}

/** `<wa-option>`s for a fixed list; values are encoded because they may contain spaces. */
function options(values: readonly string[], label: (v: string) => string = (v) => v) {
  return values.map((v) => `<wa-option value="${optionValue(v)}">${esc(label(v))}</wa-option>`).join("");
}

/** The Agent kind an Assignee name points at, for its avatar. */
export function kindOf(by: string): AgentKind {
  const s = by.toLowerCase();
  if (s.includes("opencode")) return "opencode";
  if (s.includes("claude")) return "claude-code";
  if (s.includes("codex")) return "codex";
  if (s.includes("openbot")) return "openbot";
  if (s.includes("cursor")) return "cursor";
  return "custom";
}

function row(label: string, value: string, cls = ""): string {
  const c = cls ? ` class="${cls}"` : "";
  return `<dt${c}>${label}</dt><dd${c}>${value}</dd>`;
}

const none = (text: string) => `<span class="muted">${text}</span>`;

/**
 * The ข้อมูล tab: one fact per line — who and in what order (editable),
 * then Git (copyable), then the PR and the notes on this Ticket.
 */
function infoList(t: Ticket): string {
  const copy = (v: string) =>
    `<span class="dw-copy"><code title="${esc(v)}">${esc(v)}</code><wa-copy-button value="${esc(v)}" copy-label="คัดลอก" success-label="คัดลอกแล้ว"></wa-copy-button></span>`;
  const waitingOn = t.blockedBy.map((r) => `<a class="mono" href="${ticketHref(refProject(r), r)}">${esc(r)}</a>`).join(", ");
  const git = (
    [
      ["Branch", t.branch],
      ["Worktree", t.worktree],
      ["herdr tab", t.tab],
      ["โมเดล", t.model],
    ] as const
  ).filter(([, v]) => v);
  const created = t.history[0] ? ` · ${when(t.history[0].at)}` : "";
  const plan = t.planId ? ` · <button type="button" class="dw-chip" data-open-plan="${t.planId}">แผน #${t.planId}</button>` : "";
  const notes = projectNotes(t.project).filter((n) => n.ticket === t.ref);
  return `
    <dl class="dw-info">
      ${row(
        "Assignee",
        `${t.by ? avatar(kindOf(t.by), { size: "s", name: t.by }) : ""}<wa-input size="s" class="dw-control sr-label" label="Assignee" data-tfield="by" value="${esc(t.by)}" placeholder="ยังไม่มีคนรับ"></wa-input>`,
      )}
      ${row(
        "Priority",
        `<wa-select size="s" class="dw-control dw-narrow sr-label" label="Priority" data-tfield="priority" value="${optionValue(t.priority)}">${options(PRIORITIES)}</wa-select>
         <span class="dw-info-side muted small">สร้างโดย ${esc(t.plannedBy === "owner" ? "คุณ" : t.plannedBy)}${plan}${created}</span>`,
      )}
      ${sprintFields(t)}
      ${row(
        "Blocked by",
        `<wa-input size="s" class="dw-control code-input sr-label" label="Blocked by (ref คั่นด้วยจุลภาค)" data-tfield="blockedBy" value="${esc(t.blockedBy.join(", "))}" placeholder="ไม่มี"></wa-input>
         ${t.blocked && t.status !== "done" ? `<span class="dw-info-warn small">รอ ${waitingOn}</span>` : ""}`,
      )}
      ${git.map(([k, v], i) => row(k, copy(v), i === 0 ? "is-group" : "")).join("") || row("Branch", none("ยังไม่รายงาน"), "is-group")}
      ${row(
        "PR",
        t.pr
          ? `${t.pr.url ? `<a class="mono" href="${esc(t.pr.url)}" target="_blank" rel="noreferrer">#${t.pr.number}<wa-icon name="arrow-up-right" label="เปิดใน GitHub"></wa-icon></a>` : `<span class="mono">#${t.pr.number}</span>`}${prPill(t.pr)}${ciPill(t.ci)}`
          : none("ยังไม่เปิด"),
      )}
      ${t.status === "on-staging" ? row("Staging", stagingLink(state.project?.links.staging) || none("ระบบยังไม่มีลิงก์ staging")) : ""}
      ${row(
        "โน้ต",
        `${notes.map((n) => `<span class="dw-chip is-note" data-note-open="${n.id}" role="button" tabindex="0"><wa-icon name="book" aria-hidden="true"></wa-icon>${esc(n.title)}</span>`).join("")}
         <wa-button size="xs" appearance="plain" data-dw-note><wa-icon slot="start" name="plus"></wa-icon>เก็บเป็นโน้ต</wa-button>`,
        "is-group",
      )}
    </dl>`;
}

/** Value of the "ไม่มี" choice in the Sprint, Type and Severity pickers. */
const NO_VALUE = "__none";

/** The Sprint Board fields (Sprint Board spec "ช่องใหม่บน Ticket"): each may be empty. */
function sprintFields(t: Ticket): string {
  const pick = (field: string, label: string, value: string | null, choices: [string, string][]) =>
    `<wa-select size="s" class="dw-control ${field === "sprint" ? "" : "dw-narrow "}sr-label" label="${label}" data-tfield="${field}" value="${value ? optionValue(value) : NO_VALUE}">
      <wa-option value="${NO_VALUE}">ไม่มี</wa-option>
      ${choices.map(([v, l]) => `<wa-option value="${optionValue(v)}">${esc(l)}</wa-option>`).join("")}
    </wa-select>`;
  // Closed Sprints cannot take a Ticket; the Ticket's own Sprint stays listed so the picker shows it.
  const sprints = state.sprints.filter((s) => s.state !== "closed" || s.id === t.sprint?.id);
  const sprintChoices: [string, string][] = sprints.map((s) => [String(s.id), `${s.name}${s.state === "active" ? " · ปัจจุบัน" : s.state === "closed" ? " · ปิดแล้ว" : ""}`]);
  if (t.sprint && !sprints.some((s) => s.id === t.sprint!.id)) sprintChoices.push([String(t.sprint.id), t.sprint.name]);
  const release = (kind: ReleaseKind, field: "uatRelease" | "prodRelease", label: string, placeholder: string) =>
    `<span class="dw-release">
      <wa-input size="s" class="dw-control dw-release-input sr-label" label="${label}" data-tfield="${field}" value="${esc(t[field] ?? "")}" placeholder="${placeholder}" autocomplete="off"></wa-input>
      <wa-button size="xs" appearance="outlined" data-dw-release="${kind}" title="เติมรอบถัดไปของวันนี้">รอบใหม่วันนี้</wa-button>
    </span>`;
  return `
    ${row("Sprint", pick("sprint", "Sprint", t.sprint ? String(t.sprint.id) : null, sprintChoices), "is-group")}
    ${row("Type", pick("type", "Type", t.type, TICKET_TYPES.map((v) => [v, v])))}
    ${row("Severity", pick("severity", "Severity", t.severity, SEVERITIES.map((v) => [v, v])))}
    ${row("รอบ UAT", release("uat", "uatRelease", "รอบ UAT", "uat-YYYY.MM.DD-N"))}
    ${row("รอบ Prod", release("prod", "prodRelease", "รอบ Prod", "vYYYY.MM.DD-N"))}`;
}

/** Today as YYYY-MM-DD on this machine. */
function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Open todos the Agent left on this Ticket; open blocking ones are what "ถูกบล็อก" means here. */
function ticketTodos(t: Ticket): InboxRequest[] {
  return state.todos.filter((r) => r.ticket === t.ref && r.status === "open");
}

/** The todo waits, the review asks for changes: what keeps the Ticket stuck. */
function alerts(t: Ticket): string {
  const todos = ticketTodos(t).map(
    (r) => `<a class="dw-alert is-todo" href="#/inbox">
        <wa-icon name="${r.type === "secret" ? "key" : r.type === "login" ? "lock" : "inbox"}" aria-hidden="true"></wa-icon>
        <span><b>${r.agent ? `${esc(r.agent.name)} รอคุณ` : "รอคุณ"}:</b> ${esc(r.title)}</span>
        <span class="dw-alert-go">ไปที่รอคุณ</span>
      </a>`,
  );
  const pr = t.pr && prNeedsFix(t) && t.status !== "done"
    ? `<div class="dw-alert is-review">
        <wa-icon name="${t.pr.state === "DIRTY" ? "code-merge" : "pen"}" aria-hidden="true"></wa-icon>
        <span><b>${t.pr.state === "DIRTY" ? "PR มี conflict" : "รีวิวขอแก้"}</b> ใน PR #${t.pr.number}</span>
        ${t.pr.url ? `<a class="dw-alert-go" href="${esc(t.pr.url)}" target="_blank" rel="noreferrer">ดูความเห็น</a>` : ""}
      </div>`
    : "";
  const decide = t.status === "unclear" && !todos.length
    ? `<a class="dw-alert is-todo" href="#/inbox"><wa-icon name="circle-question" aria-hidden="true"></wa-icon><span><b>รอคุณตัดสิน</b> ก่อน Agent ทำต่อ</span><span class="dw-alert-go">ไปที่รอคุณ</span></a>`
    : "";
  return todos.join("") + decide + pr;
}

/* ----- การรัน (ADR-0006 / 0007) ----- */

function runPhase(t: Ticket): RunPhase | null {
  const r = t.run;
  if (!r) return null;
  if (r.state === "running" || r.state === "lost") return r.state;
  // Ended but the Ticket did not move on: the run stopped part way.
  return t.status === "in-progress" || t.status === "queued" ? "stopped" : "ended";
}

const PHASE_PILL: Record<RunPhase, string> = {
  running: pill("success", "กำลังรัน", { dot: true }),
  stopped: pill("warning", "หยุดกลางทาง"),
  lost: pill("danger", "ขาดการติดต่อ", { dot: true }),
  ended: pill("neutral", "จบแล้ว"),
};

const at = (iso: string) => new Date(iso).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" });
const when = (iso: string) => `<span title="${esc(at(iso))}">${esc(ago(iso))}</span>`;
const machineName = (name: string) => (name === SERVER_MACHINE ? "เครื่องที่รันบอร์ดนี้" : machineLabel(name));

function runSection(t: Ticket): string {
  const r = t.run;
  const phase = runPhase(t);
  const quota = t.quotaStop
    ? `<wa-callout variant="warning" size="small"><span class="small"><wa-icon name="gauge"></wa-icon> หยุดเพราะโควตา · ${esc(at(t.quotaStop.at))}</span> ${requeueButton(t.ref)}</wa-callout>`
    : "";
  if (!r || !phase) {
    // Work done through /pick-task in a terminal: the board has no run to show.
    const byHand = t.status === "in-progress" || t.status === "unclear" || t.status === "in-review";
    if (!byHand && !quota) return "";
    return section("การรัน", `${byHand ? `<p class="muted small">${esc(t.by || "Agent")} ทำผ่าน /pick-task ในเทอร์มินัล ไม่ได้รันจากบอร์ด</p>` : ""}${quota}`);
  }
  const time =
    phase === "running"
      ? `เริ่ม ${when(r.startedAt)}`
      : phase === "lost"
        ? `ติดต่อล่าสุด ${when(r.lostSince ?? r.startedAt)} · เริ่ม ${when(r.startedAt)}`
        : `จบ ${when(r.endedAt ?? r.startedAt)} · เริ่ม ${when(r.startedAt)}`;
  const failed = r.state === "failed" ? `${pill("danger", "รันไม่สำเร็จ")} ` : "";
  return `
    <section class="dw-sec">
      <h4>การรัน ${PHASE_PILL[phase]}${r.stopRequestedAt && (phase === "running" || phase === "lost") ? ` ${pill("warning", "กำลังหยุด")}` : ""}</h4>
      <dl class="dw-kv">
        ${row("เครื่อง", `<wa-icon name="server" aria-hidden="true"></wa-icon> ${esc(machineName(r.machine))}`)}
        ${row("Session", `<code>${esc(r.sessionId || "—")}</code>`)}
        ${row("Worktree", r.worktree ? `<code class="dw-wrap">${esc(r.worktree)}</code>` : none("—"))}
        ${row("เวลา", time)}
        ${row("ล่าสุด", r.note ? `${failed}<span class="dw-last">${esc(r.note)}</span>` : failed || none(phase === "running" ? "ยังไม่มีข้อความ" : "—"))}
      </dl>
      ${
        phase === "lost"
          ? `<p class="dw-hint">ตัวรันบน${esc(machineLabel(r.machine))} ไม่ได้รายงานมา บอร์ดยังไม่ถือว่าการรันนี้จบ — งานอาจยังเดินอยู่บนเครื่องนั้น ถ้าเครื่องไม่กลับมาแล้ว ถอดเครื่องเพื่อปิดการรันนี้ แล้วรันต่อที่อื่นได้ แต่งานที่ยังไม่ push จะไม่ตามมา</p>`
          : ""
      }
      ${quota}
    </section>`;
}

/* ----- รายละเอียด (markdown) + ไฟล์แนบ ----- */

/** What the file picker offers; the board checks each file again. */
const PICKER_ACCEPT = "image/png,image/jpeg,image/gif,image/webp,.md,.markdown,.html,.htm,text/markdown,text/html";

/** Text files by extension (the board decides the same way). */
const TEXT_TYPE: Record<string, string> = { md: "text/markdown", markdown: "text/markdown", html: "text/html", htm: "text/html" };

/**
 * The รายละเอียด tab: the tab names it, so no heading — the length and an
 * อ่าน / แก้ไข switch, then the text on a sheet or the editor in the same frame.
 */
function renderDetail(t: Ticket): string {
  // Thai has no spaces between words: count characters, not words.
  const chars = t.detail.trim().length;
  const sheet =
    detailMode === "edit"
      ? `<wa-textarea class="sr-label detail-input" label="รายละเอียด" data-tfield="detail" rows="10" resize="auto"
           placeholder="เขียนเป็น markdown ได้ · วางรูปหรือลากไฟล์มาวางได้" value="${esc(t.detail)}"></wa-textarea>
         <div class="detail-help muted small"><span><b>#</b> หัวข้อ</span><span><b>-</b> รายการ</span><span><b>&gt;</b> อ้างอิง</span><span><b>\`…\`</b> code</span><span class="detail-help-save">บันทึกเมื่อคลิกออก</span></div>`
      : t.detail
        ? `<article class="markdown-body detail-sheet" data-detail-view>${renderMarkdown(t.detail, t.attachments.map((a) => a.url))}</article>`
        : `<button type="button" class="detail-empty" data-detail-write><wa-icon name="pen" aria-hidden="true"></wa-icon><span>ยังไม่มีรายละเอียด</span><span class="muted small">กดเพื่อเขียนว่าต้องทำอะไร ทำไม และเสร็จแล้วหน้าตาเป็นยังไง</span></button>`;
  return `
    <section class="detail-field" data-detail-drop>
      <div class="detail-bar">
        <span class="muted small">${chars ? `${chars.toLocaleString("th-TH")} ตัวอักษร · ` : ""}markdown</span>
        <wa-radio-group size="s" orientation="horizontal" class="sr-label" label="โหมดรายละเอียด" data-detail-mode value="${detailMode}">
          <wa-radio appearance="button" value="view"><wa-icon slot="start" name="book" aria-hidden="true"></wa-icon>อ่าน</wa-radio>
          <wa-radio appearance="button" value="edit"><wa-icon slot="start" name="pen" aria-hidden="true"></wa-icon>แก้ไข</wa-radio>
        </wa-radio-group>
      </div>
      ${sheet}
    </section>`;
}

const isImage = (a: TicketAttachment) => isImageType(a.mime);

const ATTACH_HINT = "รูป PNG / JPEG / GIF / WebP หรือ .md / .html ไม่เกิน 10 MB";

function removeButton(a: TicketAttachment): string {
  return `<wa-button size="xs" appearance="plain" class="attach-remove" data-remove-attachment="${a.id}" data-name="${esc(a.filename)}">
      <wa-icon name="trash" label="ลบ ${esc(a.filename)}"></wa-icon>
    </wa-button>`;
}

/**
 * ไฟล์แนบ, after the detail: pictures in a 3-up grid, .md / .html as rows,
 * and a drop zone — large while there is nothing, a thin line after.
 */
function renderAttachments(t: Ticket): string {
  const images = t.attachments.filter(isImage);
  const files = t.attachments.filter((a) => !isImage(a));
  const grid = images.length
    ? `<wa-lightbox class="attach-grid" label="รูปแนบของ ${esc(t.ref)}">${images
        .map(
          (a) => `<figure class="attach-item">
            <wa-lightbox-item src="${esc(a.url)}" caption="${esc(a.filename)}"><img src="${esc(a.url)}" alt="${esc(a.filename)}" loading="lazy"></wa-lightbox-item>
            <figcaption class="small"><span class="attach-name" title="${esc(a.filename)}">${esc(a.filename)}</span><span class="muted"><wa-format-bytes value="${a.size}"></wa-format-bytes></span></figcaption>
            ${removeButton(a)}
          </figure>`,
        )
        .join("")}</wa-lightbox>`
    : "";
  const list = files.length
    ? `<ul class="attach-files">${files
        .map((a) => {
          const html = a.mime === "text/html";
          return `<li class="attach-file">
            <span class="attach-kind is-${html ? "html" : "md"}">${html ? "HTML" : "MD"}</span>
            <button type="button" class="attach-open" data-open-attachment="${a.id}"><span class="attach-name">${esc(a.filename)}</span></button>
            <span class="muted small attach-meta"><wa-format-bytes value="${a.size}"></wa-format-bytes> · ${a.by === "owner" ? "คุณ" : esc(a.by)}</span>
            ${removeButton(a)}
          </li>`;
        })
        .join("")}</ul>`
    : "";
  const some = t.attachments.length > 0;
  return `
    <section class="dw-sec attach-sec" data-detail-drop>
      <div class="detail-head">
        <h4>ไฟล์แนบ${some ? ` <span class="dw-count">${t.attachments.length}</span>` : ""}</h4>
        ${some ? `<wa-button size="s" appearance="plain" data-attach-pick title="${ATTACH_HINT}"><wa-icon slot="start" name="plus"></wa-icon>แนบไฟล์</wa-button>` : ""}
      </div>
      ${grid}${list}
      <button type="button" class="attach-drop${some ? " is-slim" : ""}" data-attach-pick>
        <wa-icon name="paperclip" aria-hidden="true"></wa-icon>
        <span>ลากไฟล์มาวาง กด <kbd>⌘V</kbd> หรือ <u>เลือกไฟล์</u></span>
        ${some ? "" : `<span class="muted small">${ATTACH_HINT}</span>`}
      </button>
      <input type="file" accept="${PICKER_ACCEPT}" multiple hidden data-attach-input>
    </section>`;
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
      toast(`แนบ ${file.name} ไม่สำเร็จ: ${errorText(err)}`, "danger");
    }
  }
  return out;
}

/**
 * Attach files and put them in the detail: at the cursor while editing,
 * otherwise on new lines at the end. Saves the detail in the same step.
 */
async function attachFiles(files: File[]) {
  const t = state.ticket;
  if (!t || !files.length) return;
  const findArea = () => drawer.querySelector<DetailTextarea>("wa-textarea[data-tfield='detail']");
  // Remember the cursor now: focus may move, and the drawer may re-render, while uploading.
  const before = findArea();
  const start = before?.input?.selectionStart ?? null;
  const end = before?.input?.selectionEnd ?? null;
  const added = await uploadFiles(t.ref, files);
  if (!added.length) return;
  const block = added.join("\n");
  const area = findArea();
  let detail: string;
  if (area && start !== null && end !== null) {
    const pos = Math.min(start, area.value.length);
    const headText = area.value.slice(0, pos);
    const text = `${headText && !headText.endsWith("\n") ? "\n" : ""}${block}\n`;
    area.setRangeText(text, pos, Math.min(Math.max(end, pos), area.value.length), "end");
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
  const doctype = doc.doctype ? `<!DOCTYPE ${esc(doc.doctype.name)}>` : "";
  return doctype + doc.documentElement.outerHTML;
}

/** A kit dialog over the drawer, removed when it closes. */
function showDialog(label: string, html: string, opts: { width?: string; className?: string } = {}): HTMLElement & { open: boolean } {
  const dialog = document.createElement("wa-dialog") as HTMLElement & { open: boolean };
  dialog.setAttribute("label", label);
  dialog.setAttribute("light-dismiss", "");
  if (opts.className) dialog.classList.add(opts.className);
  if (opts.width) dialog.style.setProperty("--width", opts.width);
  dialog.innerHTML = html;
  document.body.append(dialog);
  dialog.addEventListener("wa-after-hide", (e) => e.target === dialog && dialog.remove());
  requestAnimationFrame(() => (dialog.open = true));
  return dialog;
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
    return toast(`เปิด ${a.filename} ไม่ได้: ${errorText(err)}`, "danger");
  }
  const html = a.mime === "text/html";
  const dialog = showDialog(
    a.filename,
    `${
      html
        ? `<p class="muted small">พรีวิวแบบปิด script — ลิงก์และฟอร์มในไฟล์ถูกปิด และไม่โหลดอะไรจากนอกเครื่อง</p>
           <iframe class="file-frame" sandbox title="${esc(a.filename)}"></iframe>`
        : `<div class="markdown-body">${renderMarkdown(text, ticket.attachments.map((x) => x.url))}</div>`
    }
    <wa-button slot="footer" appearance="outlined" href="${esc(a.url)}" download="${esc(a.filename)}">ดาวน์โหลด</wa-button>
    <wa-button slot="footer" variant="brand" data-dialog="close">ปิด</wa-button>`,
    { className: "file-viewer" },
  );
  // Set as a property: no attribute escaping to get wrong.
  if (html) dialog.querySelector("iframe")!.srcdoc = previewDocument(text);
  // Links and pictures inside a rendered .md open in the board's viewers, like the detail's.
  dialog.addEventListener("click", (e) => {
    const inline = (e.target as HTMLElement).closest<HTMLElement>("img[data-md-image], a[data-md-attachment]");
    if (!inline) return;
    e.preventDefault();
    openAttachment(inline.getAttribute("src") ?? inline.getAttribute("href") ?? "");
  });
}

/** Open an attachment inside the board: images in the lightbox, .md / .html in the file viewer. */
function openAttachment(url: string) {
  const t = state.ticket;
  const a = t?.attachments.find((x) => x.url === url);
  if (!t || !a) return;
  if (!isImage(a)) return void openTextAttachment(a, t);
  const box = drawer.querySelector<HTMLElement & { index: number; open: boolean }>("wa-lightbox");
  const items = [...drawer.querySelectorAll<HTMLElement>("wa-lightbox-item")];
  const i = items.findIndex((item) => item.getAttribute("src") === url);
  if (box && i !== -1) {
    box.index = i;
    box.open = true;
  }
}

/* ----- เกณฑ์ผ่าน, PR, โน้ต, ประวัติ ----- */

function acSection(t: Ticket): string {
  const done = t.ac.filter((a) => a.done).length;
  const list = t.ac.length
    ? `<div class="ac-list dw-checks">${t.ac.map((a, i) => `<wa-checkbox class="${a.done ? "is-done" : ""}" data-ac="${i}" ${a.done ? "checked" : ""}>${esc(a.text)}</wa-checkbox>`).join("")}</div>`
    : "";
  return section(
    "เกณฑ์ผ่าน",
    `${list}
    <form data-add-ac class="inline-add">
      <wa-input name="text" size="s" class="sr-label dashed" label="เพิ่มเกณฑ์ผ่าน" placeholder="＋ เพิ่มเกณฑ์ผ่าน แล้วกด Enter" autocomplete="off"></wa-input>
    </form>`,
    t.ac.length ? `${done}/${t.ac.length}` : "",
  );
}

/** What pick-task wrote back under its headings, and the owner's answers, oldest first. */
function renderSections(t: Ticket): string {
  return `<ol class="sections">${t.sections
    .map(
      (s) => `<li class="section-entry">
        <div class="small"><b>## ${esc(s.heading)}</b> <span class="muted">· ${s.by === "owner" ? "คุณ" : esc(s.by)} · ${esc(at(s.at))}</span></div>
        <div class="section-body small">${esc(s.body)}</div>
      </li>`,
    )
    .join("")}</ol>`;
}

function historyList(t: Ticket): string {
  return `<ol class="dw-hist">${t.history
    .slice()
    .reverse()
    .map(
      (h) => `<li class="${h.to === "done" ? "is-done" : ""}">
        <span>${h.actor === "owner" ? "คุณ" : esc(h.actor)} ${h.from ? `ย้าย ${STATUS_LABEL[h.from]} → ` : "สร้างเป็น "}${STATUS_LABEL[h.to]}</span>
        <time datetime="${esc(h.at)}" title="${esc(at(h.at))}">${esc(ago(h.at))}</time>
      </li>`,
    )
    .join("")}</ol>`;
}

/* ----- Footer: a note to the Agent + the next step for the status ----- */

/** "ถูกบล็อก" for the footer: waiting on the owner (a todo, a decision) or its run lost touch. */
function stuck(t: Ticket): boolean {
  if (t.status === "done" || t.status === "draft") return false;
  return t.status === "unclear" || ticketTodos(t).some((r) => r.blocking) || runPhase(t) === "lost";
}

function footer(t: Ticket): string {
  const talk = t.status === "in-progress" || t.status === "unclear" || stuck(t);
  const message = talk
    ? `<form class="dw-message" data-dw-message>
        <wa-input name="text" size="s" class="sr-label" label="ฝากถึง Agent" placeholder="ฝากถึง Agent ที่ทำ Ticket นี้…" autocomplete="off"
          hint="ห้ามใส่ค่าลับ (key, รหัสผ่าน, OTP) — บอร์ดปลุก Agent ที่ทำ Ticket นี้ให้อ่าน และบันทึกในความเคลื่อนไหวของระบบ"></wa-input>
        <wa-button size="s" appearance="outlined" type="submit">ฝาก</wa-button>
      </form>`
    : "";
  return `
    ${message}
    <div class="dw-keys muted small"><kbd>J</kbd> <kbd>K</kbd> เลื่อน Ticket · <kbd>Esc</kbd> ปิด</div>`;
}

/** A greyed รัน and why, as plain text. */
const disabledRun = (label: string, why: string) => disabledRunHtml(label, esc(why));

/** A greyed รัน waiting on other Tickets, each a link to its page. */
function waitingRun(refs: string[]): string {
  const links = refs.map((r) => `<a class="mono" href="${ticketHref(refProject(r), r)}">${esc(r)}</a>`).join(", ");
  return disabledRunHtml("รัน", `รอ ${links} เสร็จก่อน`);
}

/** `whyHtml` must already be escaped: only `disabledRun` and `waitingRun` call this. */
const disabledRunHtml = (label: string, whyHtml: string) =>
  `<wa-button variant="brand" disabled><wa-icon slot="start" name="play"></wa-icon>${esc(label)}</wa-button><span class="muted small dw-why">${whyHtml}</span>`;

/**
 * รัน, and where: the machines come from the board's answer. A picker only
 * when the board says there is a choice; work in progress stays on its machine.
 */
function runControls(t: Ticket, label = runLabel(t)): string {
  if (!canRun(t)) return "";
  const p = state.placement;
  const unknown = t.status === "in-progress" && !t.run ? "data-run-unknown" : "";
  if (!p) return runButton(t, "accent");
  // Why it cannot run now (another run of the ระบบ, its machine not connected …) is the board's answer, word for word.
  if (p.cannotRun) return disabledRun(label, p.cannotRun);
  const connected = p.targets.filter((x) => x.connected);
  if (p.pinned) {
    const where = `<span class="dw-machine" title="ต้องรันต่อบนเครื่องเดิม เพราะ session และงานที่ยังไม่ push อยู่ที่นั่น"><wa-icon name="server" aria-hidden="true"></wa-icon> ${esc(machineName(p.pinned))} · เครื่องเดิม</span>`;
    return `<wa-button variant="brand" data-run="${esc(t.ref)}" ${unknown}><wa-icon slot="start" name="play"></wa-icon>${esc(label)}</wa-button>${where}`;
  }
  // No machine has the repo yet: รัน asks for the server's path (queue.ts), as before.
  if (!p.targets.length || !connected.length) return runButton(t, "accent");
  if (!p.choose) {
    return `${runButton(t, "accent")}<span class="dw-machine muted small"><wa-icon name="server" aria-hidden="true"></wa-icon> ${esc(machineName(connected[0]!.name))}</span>`;
  }
  const last = localStorage.getItem(`devboard-run-machine:${p.project}`);
  const preset = connected.find((x) => x.name === last)?.name ?? connected[0]!.name;
  return `
    <wa-button variant="brand" data-dw-run ${unknown}><wa-icon slot="start" name="play"></wa-icon>${esc(label)}</wa-button>
    <wa-select size="s" class="dw-machine-select sr-label" label="รันที่เครื่อง" data-dw-machine value="${optionValue(preset)}">
      ${p.targets.map((x) => `<wa-option value="${optionValue(x.name)}" ${x.connected ? "" : "disabled"}>${esc(machineName(x.name))}${x.connected ? "" : " (ไม่ได้ต่อ)"}</wa-option>`).join("")}
    </wa-select>`;
}

/** หยุด for a run that has not ended; once asked, what the board is waiting for. */
function stopControl(t: Ticket): string {
  const r = t.run;
  if (!r || (r.state !== "running" && r.state !== "lost")) return "";
  if (r.stopRequestedAt) {
    const wait = r.machine === SERVER_MACHINE ? "" : `<span class="muted small dw-why">รอ${esc(machineLabel(r.machine))}รับคำสั่งหยุด</span>`;
    return `<wa-button appearance="outlined" disabled loading>กำลังหยุด</wa-button>${wait}`;
  }
  return `<wa-button appearance="outlined" variant="danger" data-dw-stop><wa-icon slot="start" name="stop"></wa-icon>หยุด</wa-button>`;
}

function actions(t: Ticket): string {
  const phase = runPhase(t);
  const lostOn = phase === "lost" && t.run!.machine !== SERVER_MACHINE ? t.run!.machine : null;
  const unplug = lostOn ? `<wa-button appearance="outlined" variant="danger" data-dw-unplug="${esc(lostOn)}">ถอด${esc(machineLabel(lostOn))}</wa-button>` : "";
  const log = `<wa-button appearance="outlined" data-dw-log><wa-icon slot="start" name="list"></wa-icon>ดู log</wa-button>`;
  switch (t.status) {
    case "draft":
      return t.planId
        ? `<wa-button variant="brand" data-open-plan="${t.planId}">ตรวจในแผน<wa-icon slot="end" name="arrow-right"></wa-icon></wa-button>`
        : draftApproveButton(t);
    case "on-staging":
      return `<a class="dw-go" href="#/inbox">ผ่าน / ขอแก้ ที่ todo ในรอคุณ</a>`;
    case "done":
      return `<wa-button appearance="outlined" data-dw-status="queued"><wa-icon slot="start" name="rotate-left"></wa-icon>เปิดใหม่</wa-button>`;
    case "in-review":
      return `${prNeedsFix(t) ? runControls(t) : ""}${stuck(t) ? `<a class="dw-go" href="#/inbox">ไปเคลียร์ todo</a>${unplug}` : ""}
        <span class="spacer"></span>
        <wa-button variant="brand" data-dw-status="done"><wa-icon slot="start" name="check"></wa-icon>ปิดเป็น done</wa-button>`;
    case "queued": {
      if (t.quotaStop) return requeueButton(t.ref);
      if (t.blocked) return waitingRun(t.blockedBy);
      return `${runControls(t)}
        <span class="spacer"></span>
        <wa-button appearance="plain" data-pick="${esc(t.ref)}" title="ย้ายเป็นกำลังทำ แล้วคัดลอกคำสั่ง /pick-task ไปรันเอง">หยิบไปรันเอง</wa-button>`;
    }
    default: {
      // in-progress / unclear
      if (stuck(t)) {
        return `<wa-button variant="brand" href="#/inbox">ไปเคลียร์ todo<wa-icon slot="end" name="arrow-right"></wa-icon></wa-button>${unplug}${stopControl(t)}${t.run ? log : ""}`;
      }
      if (phase === "running") {
        return `<wa-button variant="brand" data-dw-session><wa-icon slot="start" name="terminal"></wa-icon>เปิด session</wa-button>${stopControl(t)}${log}`;
      }
      if (phase === "stopped") return `${runControls(t, "รันต่อ")}${log}`;
      return `${runControls(t)}${t.run ? log : ""}`;
    }
  }
}

/* ----- Dialogs the footer opens ----- */

/** The command that opens the run's session, to copy into a terminal. */
function openSession(t: Ticket) {
  showDialog(
    `session ของ ${t.ref}`,
    `${runCommand(t)}<wa-button slot="footer" variant="brand" data-dialog="close" autofocus>เสร็จ</wa-button>`,
    { width: "520px" },
  );
}

/** OpenCode's log of the latest run, as the board reads it (`GET /api/tickets/:ref/run/log`). */
async function openLog(t: Ticket) {
  let log: RunLog;
  try {
    log = await api<RunLog>(`/api/tickets/${encodeURIComponent(t.ref)}/run/log`);
  } catch (err) {
    return toast(errorText(err), "danger");
  }
  const where = `${esc(machineName(log.machine))} · เริ่ม ${esc(at(log.startedAt))}${log.endedAt ? ` · จบ ${esc(at(log.endedAt))}` : ""}`;
  showDialog(
    `log ของ ${t.ref}`,
    `<p class="muted small">${where}</p>
     ${log.note ? `<wa-callout variant="neutral" size="small"><span class="small">${esc(log.note)}</span></wa-callout>` : ""}
     ${log.lines.length ? `<pre class="panel dw-log dw-log-lines">${log.lines.map((l) => esc(l)).join("\n")}</pre>` : ""}
     <wa-button slot="footer" variant="brand" data-dialog="close" autofocus>ปิด</wa-button>`,
    { width: "720px" },
  );
}

/** Ask the board to stop the run; on another machine it stops once that machine's runner hears. */
async function stopRun(t: Ticket) {
  const r = t.run;
  if (!r) return;
  const elsewhere = r.machine === SERVER_MACHINE ? "" : ` บน${machineLabel(r.machine)} (หยุดเมื่อตัวรันของเครื่องนั้นรับคำสั่ง)`;
  const ok = await ask(`หยุด OpenCode ที่ทำ ${t.ref} อยู่${elsewhere}? งานที่ยังไม่ commit ใน worktree ยังอยู่ รันต่อได้ใน session เดิม`, {
    confirmLabel: "หยุดการรัน",
    danger: true,
  });
  if (ok === null) return;
  try {
    const { ticket } = await api<{ ticket: Ticket }>(`/api/tickets/${encodeURIComponent(t.ref)}/run/stop`, { body: {} });
    toast(ticket.run?.state === "running" || ticket.run?.state === "lost" ? `ส่งคำสั่งหยุด ${t.ref} แล้ว` : `หยุด ${t.ref} แล้ว`, "success");
    ctx.changed(ticket);
  } catch (err) {
    toast(errorText(err), "danger");
  }
  refreshDrawer(t.ref);
}

async function unplugMachine(name: string) {
  const ok = await ask(`ถอด${machineLabel(name)}ออกจากบอร์ด? การรันที่ค้างบนเครื่องนั้นจะถูกปิด รันต่อที่เครื่องอื่นได้ แต่งานที่ยังไม่ push จะไม่ตามมา`, {
    confirmLabel: "ถอดเครื่อง",
    danger: true,
  });
  if (ok === null) return;
  try {
    await api(`/api/machines/${encodeURIComponent(name)}`, { method: "DELETE" });
    toast(`ถอด${machineLabel(name)}แล้ว`, "success");
  } catch (err) {
    toast(errorText(err), "danger");
  }
  refreshDrawer();
}

/** A message to the Agent on this Ticket: the board wakes it, and it reads the message with get_messages. */
async function sendMessage(t: Ticket, form: HTMLFormElement) {
  const input = form.querySelector("wa-input") as unknown as { value: string };
  const text = input.value.trim();
  if (!text) return;
  try {
    const { message, notice } = await api<{ message: AgentMessage; notice: string | null }>(
      `/api/tickets/${encodeURIComponent(t.ref)}/messages`,
      { body: { text } },
    );
    input.value = "";
    // Whether anyone was woken is the board's word, and it stays in the drawer, not only in a toast.
    form.querySelector(".dw-message-notice")?.remove();
    if (notice) {
      form.insertAdjacentHTML(
        "beforeend",
        `<wa-callout class="dw-message-notice" variant="warning" size="small"><span class="small">ฝากไว้แล้ว · ${esc(notice)}</span></wa-callout>`,
      );
    }
    toast(message.agent ? `ฝากถึง ${message.agent.name} แล้ว` : "ฝากไว้ที่ Ticket แล้ว", notice ? "warning" : "success");
  } catch (err) {
    toast(errorText(err), "danger");
  }
}

/* ===== Events ===== */

/** A kit dialog or the lightbox is open over the page. */
function overlayOpen(): boolean {
  return [...document.querySelectorAll<HTMLElement & { open?: boolean }>("wa-dialog, wa-lightbox")].some((el) => el.open);
}

/**
 * The list J / K moves through for `ref`. Opened from a link or a reload,
 * there was no click to take it from: use the list on the page around the
 * Ticket's own card (its Kanban lane, its queue), if the page shows it.
 */
function listFor(ref: string): string[] {
  if (state.list.includes(ref)) return state.list;
  const card = [...document.querySelectorAll<HTMLElement>("[data-ticket-list] [data-ref], [data-ticket-list] [data-open-ticket]")].find(
    (el) => (el.dataset.ref ?? el.dataset.openTicket)?.toUpperCase() === ref,
  );
  const list = card ? listAround(card) : null;
  if (list?.includes(ref)) state.list = list;
  return state.list;
}

function step(dir: number) {
  const i = state.ref ? listFor(state.ref).indexOf(state.ref) : -1;
  const next = i < 0 ? undefined : state.list[i + dir];
  if (next) openTicket(next);
}

function isTyping(el: EventTarget | null): boolean {
  return el instanceof HTMLElement && !!el.closest("input, textarea, select, wa-input, wa-textarea, wa-select, [contenteditable]");
}

function onDrawerClick(e: MouseEvent) {
  const target = e.target as HTMLElement;
  const t = state.ticket;
  if (target.closest("[data-close-ticket]")) return closeTicket();
  const stepBtn = target.closest<HTMLElement>("[data-dw-step]");
  if (stepBtn) return step(Number(stepBtn.dataset.dwStep));
  if (!t) return;
  if (target.closest("[data-detail-write]")) return setDetailMode(t, "edit");
  if (target.closest("[data-attach-pick]")) {
    drawer.querySelector<HTMLInputElement>("[data-attach-input]")?.click();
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
  if (remove) return void removeAttachment(t, remove);
  const status = target.closest<HTMLElement>("[data-dw-status]");
  if (status) return setStatus(t, status.dataset.dwStatus as TicketStatus);
  if (target.closest("[data-dw-run]")) {
    const select = drawer.querySelector<HTMLElement & { value: string }>("[data-dw-machine]");
    const machine = select ? fromOptionValue(select.value) : "";
    if (!machine) return toast("เลือกเครื่องที่จะรันก่อน", "warning");
    localStorage.setItem(`devboard-run-machine:${t.project}`, machine);
    return void runTicket(t.ref, target.closest("[data-run-unknown]") !== null, machine);
  }
  if (target.closest("[data-dw-session]")) return openSession(t);
  if (target.closest("[data-dw-log]")) return void openLog(t);
  if (target.closest("[data-dw-stop]")) return void stopRun(t);
  const unplug = target.closest<HTMLElement>("[data-dw-unplug]");
  if (unplug) return void unplugMachine(unplug.dataset.dwUnplug!);
  const release = target.closest<HTMLElement>("[data-dw-release]");
  if (release) {
    const kind = release.dataset.dwRelease as ReleaseKind;
    const label = nextRelease(kind, localToday(), state.releases[kind]);
    return void patchTicket(t.ref, { [kind === "uat" ? "uatRelease" : "prodRelease"]: label }, `${t.ref} → ${label}`);
  }
  if (target.closest("[data-dw-note]")) return openNew({ project: t.project, ticket: t.ref });
  if (target.closest("[data-dw-delete]")) return void deleteTicket(t);
}

/** Delete the Ticket for good; the board refuses while a run holds it, and says why. */
async function deleteTicket(t: Ticket) {
  const ok = await ask(
    `ลบ ${t.ref} "${t.title}" ถาวร? ประวัติ ไฟล์แนบ และบันทึกการรันของ Ticket นี้หายไปด้วย กู้คืนไม่ได้ — worktree และ branch ในเครื่องยังอยู่`,
    { confirmLabel: "ลบ Ticket", danger: true },
  );
  if (ok === null) return;
  try {
    const { ticket } = await api<{ ticket: Ticket }>(`/api/tickets/${encodeURIComponent(t.ref)}`, { method: "DELETE" });
    toast(`ลบ ${ticket.ref} แล้ว`, "success");
    closeTicket();
    ctx.changed(ticket);
  } catch (err) {
    toast(errorText(err), "danger");
  }
}

async function removeAttachment(t: Ticket, button: HTMLElement) {
  const name = button.dataset.name ?? "";
  if ((await ask(`ลบ "${name}" จาก ${t.ref}? ในรายละเอียดจะขึ้นว่าถูกลบแล้ว`, { confirmLabel: "ลบไฟล์", danger: true })) === null) return;
  try {
    await api(`/api/attachments/${encodeURIComponent(button.dataset.removeAttachment!)}`, { method: "DELETE" });
    toast(`ลบ ${name} แล้ว`, "success");
  } catch (err) {
    toast(errorText(err), "danger");
  }
  ctx.changed(t);
  refreshDrawer(t.ref);
}

function setDetailMode(t: Ticket, mode: "edit" | "view") {
  // Show what is typed even if the save has not come back yet.
  const area = drawer.querySelector<DetailTextarea>("wa-textarea[data-tfield='detail']");
  if (area) t.detail = area.value.trim();
  detailMode = mode;
  paint();
  if (mode === "edit") requestAnimationFrame(() => drawer.querySelector<HTMLElement>("wa-textarea[data-tfield='detail']")?.focus());
}

function onDrawerChangeEvent(e: Event) {
  const el = e.target as HTMLElement & { value: string; checked: boolean };
  const t = state.ticket;
  if (!t) return;
  if (el.matches("[data-attach-input]")) {
    const input = el as unknown as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = "";
    return void attachFiles(files);
  }
  if (el.matches("[data-detail-mode]")) return setDetailMode(t, el.value === "edit" ? "edit" : "view");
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
  if (field === "sprint" || field === "type" || field === "severity") {
    const picked = fromOptionValue(el.value);
    const value = picked === NO_VALUE ? null : field === "sprint" ? Number(picked) : picked;
    const now = field === "sprint" ? (t.sprint?.id ?? null) : t[field];
    if (value === now) return;
    return void patchTicket(t.ref, { [field]: value });
  }
  if (field === "uatRelease" || field === "prodRelease") {
    const value = el.value.trim() || null;
    if (value === t[field]) return;
    return void patchTicket(t.ref, { [field]: value });
  }
  // The title is a growing textarea; it stays one line.
  const value = field === "status" || field === "priority" ? fromOptionValue(el.value) : field === "title" ? el.value.replace(/\s*\n\s*/g, " ").trim() : el.value;
  if (field === "status") return setStatus(t, value as TicketStatus);
  void patchTicket(t.ref, { [field]: value });
}

function onDrawerSubmit(e: Event) {
  const t = state.ticket;
  const target = e.target as HTMLElement;
  if (!t) return;
  const message = target.closest<HTMLFormElement>("[data-dw-message]");
  if (message) {
    e.preventDefault();
    return void sendMessage(t, message);
  }
  const form = target.closest<HTMLFormElement>("[data-add-ac]");
  if (!form) return;
  e.preventDefault();
  const text = (form.querySelector("wa-input") as unknown as { value: string }).value.trim();
  if (!text) return;
  void patchTicket(t.ref, { ac: [...t.ac, { text, done: false }] }).then(() =>
    requestAnimationFrame(() => drawer.querySelector<HTMLElement>("[data-add-ac] wa-input")?.focus()),
  );
}

/** Any element marked `data-open-ticket`, or a plain click on a Ticket link, opens the drawer over the current view. */
function onDocumentClick(e: MouseEvent) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const target = e.target as HTMLElement;
  const marked = target.closest<HTMLElement>("[data-open-ticket]");
  if (marked && !target.closest("a:not([data-open-ticket]), button, wa-button")) {
    e.preventDefault();
    return openTicket(marked.dataset.openTicket!, { from: marked });
  }
  const link = target.closest<HTMLAnchorElement>("a[href^='#/p/']");
  const ref = link && !link.target ? ticketInHash(link.getAttribute("href")!) : null;
  if (!link || !ref) return;
  e.preventDefault();
  openTicket(ref, { from: drawer.contains(link) ? null : link });
}

function onDocumentKeydown(e: KeyboardEvent) {
  // Enter / Space on a marked row opens it, like a click.
  const marked = (e.target as HTMLElement).closest?.<HTMLElement>("[data-open-ticket]");
  if (marked && (e.key === "Enter" || e.key === " ") && !isTyping(e.target)) {
    e.preventDefault();
    return openTicket(marked.dataset.openTicket!, { from: marked });
  }
  if (!state.ref || !drawer.open || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || overlayOpen()) return;
  if (e.key === "j" || e.key === "J") step(1);
  if (e.key === "k" || e.key === "K") step(-1);
}

export function initDrawer(context: DrawerContext) {
  ctx = context;
  drawer = document.getElementById("ticketDrawer") as Drawer;
  liveRender = createRenderGuard(() => drawer, paint);
  drawer.addEventListener("click", onDrawerClick);
  drawer.addEventListener("change", onDrawerChangeEvent);
  drawer.addEventListener("submit", onDrawerSubmit);
  // Keep the open tab when the drawer repaints (live updates, saves).
  drawer.addEventListener("wa-tab-show", (e) => {
    if ((e.target as HTMLElement).matches("[data-dw-tabs]")) tab = (e as CustomEvent<{ name: DrawerTab }>).detail.name;
  });
  // Esc or a click on the backdrop closes the drawer: follow it with the route.
  drawer.addEventListener("wa-after-hide", (e) => {
    if (e.target === drawer && ticketInHash(location.hash)) closeTicket();
  });
  drawer.addEventListener("keydown", (e) => {
    // Enter in the Ticket title saves it (the textarea only grows to fit).
    const title = (e.target as HTMLElement).closest?.<HTMLElement>(".dw-title-input");
    if (e.key === "Enter" && title) {
      e.preventDefault();
      title.blur();
    }
  });
  drawer.addEventListener("dragover", (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault(); // otherwise the browser opens the dropped file
    e.dataTransfer.dropEffect = "copy";
    (e.target as HTMLElement).closest("[data-detail-drop]")?.classList.add("drag-over");
  });
  drawer.addEventListener("dragleave", (e) => {
    const zone = (e.target as HTMLElement).closest("[data-detail-drop]");
    if (zone && !zone.contains(e.relatedTarget as Node)) zone.classList.remove("drag-over");
  });
  drawer.addEventListener("drop", (e) => {
    if (!e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    drawer.querySelectorAll(".drag-over").forEach((el) => el.classList.remove("drag-over"));
    void attachFiles([...e.dataTransfer.files]);
  });
  // Paste anywhere while a Ticket is open (not into another dialog) attaches to that Ticket.
  document.addEventListener("paste", (e) => {
    if (!state.ticket || !drawer.open || overlayOpen()) return;
    const files = [...(e.clipboardData?.files ?? [])];
    if (!files.length) return;
    e.preventDefault();
    void attachFiles(files);
  });
  document.addEventListener("click", onDocumentClick);
  document.addEventListener("keydown", onDocumentKeydown);
  syncDrawer();
}

/** Mark the open Ticket's Kanban card again after the page under the drawer re-renders. */
export function markOpenCard() {
  markKanban(state.ref);
}
