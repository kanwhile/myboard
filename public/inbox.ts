import type { PublishedChange } from "../src/core/changes.ts";
import type { Project } from "../src/core/domain.ts";
import { REQUEST_TYPE_LABELS, type InboxRequest, type RequestWhere } from "../src/core/request-domain.ts";
import { ask, pill } from "./kit.ts";

/**
 * รอคุณ (Inbox) and Attention Needed, plus the bits other views embed:
 * the "รอคุณ" summary number, the card chip and a ระบบ's todo list.
 * Talks only to the REST adapter. There is no input for a secret anywhere.
 */

export type InboxContext = {
  render(): void;
  /** Re-render for a pushed change; waits while the owner is typing. */
  liveRender(): void;
  toast(message: string): void;
  projects(): Project[];
};

type Summary = { open: number; blocking: number; byProject: Record<string, { open: number; blocking: number }> };
type AttentionItem = Project & { reasons: string[] };

const state = {
  requests: [] as InboxRequest[],
  summary: { open: 0, blocking: 0, byProject: {} } as Summary,
  attention: [] as AttentionItem[],
  error: "",
  adding: false,
};

let ctx: InboxContext;

export const inboxViews = [
  { id: "inbox", label: "รอคุณ", render: renderInbox, badge: () => state.summary.open },
  { id: "attention", label: "ต้องโฟกัส", render: renderAttention, badge: () => state.attention.length },
];

/* ===== Data ===== */

async function api<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message ?? `HTTP ${res.status}`);
  return data as T;
}

async function refresh(live = false) {
  try {
    const [summary, { requests }, { projects }] = await Promise.all([
      api<Summary>("/api/requests/summary"),
      api<{ requests: InboxRequest[] }>("/api/requests"),
      api<{ projects: AttentionItem[] }>("/api/attention"),
    ]);
    state.summary = summary;
    state.requests = requests;
    state.attention = projects;
    state.error = "";
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err);
  }
  if (live) ctx.liveRender();
  else ctx.render();
}

export function initInbox(context: InboxContext) {
  ctx = context;
  document.addEventListener("click", onClick);
  document.addEventListener("change", onChange);
  document.addEventListener("submit", onSubmit);
  refresh();
}

/**
 * Todos arrive live. ระบบ changes matter too: Attention depends on health and
 * "นิ่ง". One write can push several changes, so refetch once, shortly after.
 */
let refetch: ReturnType<typeof setTimeout> | undefined;
export function onInboxChange(change: PublishedChange) {
  if (!change.type.startsWith("todo.") && !change.type.startsWith("project.")) return;
  clearTimeout(refetch);
  refetch = setTimeout(() => refresh(true), 50);
}

/** Reconnected after a drop: refetch everything shown. */
export function resyncInbox() {
  refresh(true);
}

/* ===== Pieces other views embed ===== */

/** "รอคุณ" summary number for the top of the Command Center. */
export function renderInboxKpis(): string {
  const { open, blocking } = state.summary;
  const attention = state.attention.length;
  return `
    <div class="kpis">
      <a class="kpi-link" href="#/inbox">
        <wa-card class="kpi" style="--kpi-accent: ${open ? "var(--warning)" : "var(--success)"}">
          <span class="kpi-title">รอคุณ (Todo จาก Agent)</span>
          <span class="kpi-value">${open}</span>
          <span class="kpi-sub">${blocking ? `Agent หยุดรออยู่ ${blocking} เรื่อง` : "ไม่มีเรื่องด่วน"}</span>
        </wa-card>
      </a>
      <a class="kpi-link" href="#/attention">
        <wa-card class="kpi" style="--kpi-accent: ${attention ? "var(--error)" : "var(--success)"}">
          <span class="kpi-title">ต้องโฟกัส / ติดปัญหา</span>
          <span class="kpi-value">${attention}</span>
          <span class="kpi-sub">Blocked, At Risk, นิ่ง ≥ 7 วัน, Agent รอ</span>
        </wa-card>
      </a>
    </div>`;
}

/** "🙋 รอคุณ n" chip for a ระบบ card; empty when nothing waits. */
export function inboxChip(code: string): string {
  const n = state.summary.byProject[code]?.open ?? 0;
  if (!n) return "";
  return `<a class="badge-link" href="#/inbox" title="todo ที่รอคุณในระบบนี้">${pill("warning", `🙋 รอคุณ ${n}`)}</a>`;
}

/** The ระบบ page's right-hand "รอคุณ" box (ticket 02 places it). */
export function renderProjectTodos(code: string): string {
  const open = state.requests.filter((r) => r.status === "open" && r.project === code);
  if (!open.length) return "";
  return `
    <section class="panel todo-box">
      <h3 class="todo-box-title">🙋 รอคุณ ${open.length}</h3>
      ${open.map(todoRow).join("")}
    </section>`;
}

/* ===== รอคุณ page ===== */

function renderInbox(): string {
  if (state.error) return `<div class="panel empty"><h2>โหลดข้อมูลไม่สำเร็จ</h2><p class="muted">${esc(state.error)}</p></div>`;
  const open = state.requests.filter((r) => r.status === "open");
  const blocking = open.filter((r) => r.blocking);
  const rest = open.filter((r) => !r.blocking);
  const done = state.requests.filter((r) => r.status === "done");
  const box = (list: InboxRequest[]) => `<div class="panel todo-list">${list.map(todoRow).join("")}</div>`;
  return `
    <div class="stack">
      <div class="feed-bar">
        <p class="muted small">Todo ที่ Agent ฝากไว้ ไปกรอก key / ล็อกอิน / อนุมัติเองที่ปลายทาง แล้วกลับมาติ๊ก — บอร์ดไม่รับรหัสหรือ key เลย</p>
        <wa-button size="s" appearance="outlined" data-inbox-add><wa-icon slot="start" name="plus"></wa-icon>เพิ่ม todo เอง</wa-button>
      </div>
      ${state.adding ? renderAddForm() : ""}
      ${!open.length ? `<div class="panel empty-sm success-text">ไม่มีอะไรรอคุณ — Agent ทำงานต่อได้หมดแล้ว</div>` : ""}
      ${blocking.length ? `<section class="stack-sm"><h3 class="group-title waiting-text">⏸ Agent หยุดรออยู่ · ${blocking.length}</h3>${box(blocking)}</section>` : ""}
      ${rest.length ? `<section class="stack-sm"><h3 class="group-title muted">ทำเมื่อสะดวก · ${rest.length}</h3>${box(rest)}</section>` : ""}
      <section class="stack-sm">
        <h3 class="group-title muted">ทำแล้ว · ${done.length}</h3>
        <div class="panel todo-list">
          ${done.map(doneRow).join("") || `<div class="empty-sm muted">ยังไม่มี</div>`}
        </div>
      </section>
    </div>`;
}

function renderAddForm(): string {
  const options = ctx
    .projects()
    .map((p) => `<wa-option value="${esc(p.code)}">${esc(p.code)} · ${esc(p.name)}</wa-option>`)
    .join("");
  return `
    <form class="panel section form" data-inbox-form="add">
      <div class="grid-3">
        <wa-input class="span-2" name="title" label="ต้องทำอะไร" required maxlength="200" placeholder="เช่น โทรหาธนาคารเรื่อง sandbox"></wa-input>
        <wa-select name="project" label="ระบบ" value="${NONE}"><wa-option value="${NONE}">— ไม่ผูกระบบ —</wa-option>${options}</wa-select>
      </div>
      <wa-input name="detail" label="รายละเอียด" maxlength="2000"></wa-input>
      <div class="agent-actions">
        <wa-button size="s" type="submit" variant="brand" appearance="filled">เพิ่ม todo</wa-button>
        <wa-button size="s" appearance="outlined" data-inbox-add>ยกเลิก</wa-button>
      </div>
    </form>`;
}

function todoRow(r: InboxRequest): string {
  const t = REQUEST_TYPE_LABELS[r.type];
  const tick =
    r.type === "decision"
      ? `<span class="tbox dim" title="เลือกคำตอบด้านล่าง">?</span>`
      : `<wa-checkbox class="tbox" title="ติ๊กเมื่อทำเสร็จ" data-inbox-resolve="${r.id}"><span class="sr-only">ทำแล้ว: ${esc(r.title)}</span></wa-checkbox>`;
  return `
    <div class="todo ${r.blocking ? "blocking" : ""}">
      ${tick}
      <div class="todo-body">
        <div class="todo-title">${esc(r.title)}</div>
        ${r.detail ? `<div class="muted">${esc(r.detail)}</div>` : ""}
        ${whereHint(r.where)}
        ${extra(r)}
        <div class="todo-meta muted">
          <span>${t.icon} ${t.label}</span>·
          <span>${r.agent ? esc(r.agent.name) : "คุณเพิ่มเอง"}</span>
          ${r.project ? `· <wa-tag size="xs" class="code-tag">${esc(r.project)}</wa-tag>` : ""}
          ${r.ticket ? `· <span class="mono">${esc(r.ticket)}</span>` : ""}
          · <span>${ago(r.createdAt)}</span>
          ${r.source ? `· <span class="mono">pick-task ${esc(r.source)}</span>` : ""}
          ${r.blocking ? pill("warning", "⏸ Agent รออยู่") : ""}
        </div>
      </div>
    </div>`;
}

function extra(r: InboxRequest): string {
  if (r.type === "decision") {
    return `
      <div class="todo-actions">
        ${r.options
          .map(
            (o, i) =>
              `<wa-button size="s" appearance="outlined" ${o.recommended ? 'variant="brand"' : ""} data-inbox-option="${r.id}:${i}">${esc(o.label)}${o.recommended ? " · แนะนำ" : ""}</wa-button>`,
          )
          .join("")}
      </div>
      <form class="todo-actions" data-inbox-form="answer" data-id="${r.id}">
        <wa-input size="s" class="grow sr-label" name="answer" label="คำตอบของคุณ" maxlength="2000" placeholder="หรือพิมพ์คำตอบเอง"></wa-input>
        <wa-button size="s" type="submit" appearance="outlined">ตอบ</wa-button>
      </form>`;
  }
  if (r.type === "approve") {
    return `<div class="todo-actions"><wa-button size="s" appearance="outlined" data-inbox-changes="${r.id}">ขอแก้แทนการอนุมัติ</wa-button></div>`;
  }
  if (r.type === "manual" && r.checklist.length) {
    return `<div class="checklist">${r.checklist
      .map(
        (c, i) =>
          `<wa-checkbox size="s" data-inbox-check="${r.id}:${i}" ${c.done ? "checked" : ""}>${esc(c.text)}</wa-checkbox>`,
      )
      .join("")}</div>`;
  }
  return "";
}

function whereHint(w: RequestWhere): string {
  if (w.file && w.line) {
    return `
      <div class="where">
        <span class="muted">ไปกรอกที่</span> <code>${esc(w.file)}</code>
        <div class="todo-actions">
          <code class="line">${esc(w.line)}<span class="muted">ค่าของคุณ</span></code>
          <wa-button size="xs" appearance="outlined" data-inbox-copy="${esc(w.line)}">คัดลอกบรรทัด</wa-button>
          ${openFile(w.file)}
        </div>
      </div>`;
  }
  const parts: string[] = [];
  if (w.file) parts.push(`<span class="muted">ไปที่</span> <code>${esc(w.file)}</code> ${openFile(w.file)}`);
  if (w.url) parts.push(`<span class="muted">ไปทำที่</span> <a href="${esc(w.url)}" target="_blank" rel="noopener noreferrer">${esc(w.url)} ↗</a>`);
  if (w.place) parts.push(`<span class="muted">ที่</span> ${esc(w.place)}`);
  return parts.length ? `<div class="where">${parts.join("<br />")}</div>` : "";
}

/** Absolute paths open in the editor; `~` paths can only be copied (the page cannot expand them). */
function openFile(path: string): string {
  const copy = `<wa-button size="xs" appearance="outlined" data-inbox-copy="${esc(path)}">คัดลอก path</wa-button>`;
  if (!path.startsWith("/")) return copy;
  return `${copy} <wa-button size="xs" appearance="outlined" href="vscode://file${esc(encodeURI(path))}">เปิดไฟล์</wa-button>`;
}

function doneRow(r: InboxRequest): string {
  return `
    <div class="todo done">
      <span class="success-text">✓</span>
      <div class="todo-body">
        <div><span class="todo-title strike">${esc(r.title)}</span> <span class="muted">→ ${esc(r.answer ?? "")}</span></div>
        <div class="todo-meta muted">${r.agent ? esc(r.agent.name) : "คุณ"}${r.project ? " · " + esc(r.project) : ""} · ${r.resolvedAt ? ago(r.resolvedAt) : ""}</div>
      </div>
    </div>`;
}

/* ===== Attention page ===== */

function renderAttention(): string {
  if (state.error) return `<div class="panel empty"><h2>โหลดข้อมูลไม่สำเร็จ</h2><p class="muted">${esc(state.error)}</p></div>`;
  if (!state.attention.length) {
    return `<div class="panel empty-sm success-text">ทุกระบบปกติดี — ไม่มีอะไรต้องโฟกัส</div>`;
  }
  return `
    <div class="panel todo-list">
      ${state.attention
        .map(
          (p) => `
        <div class="todo">
          <div class="todo-body">
            <div class="todo-title"><wa-tag size="s" class="code-tag">${esc(p.code)}</wa-tag> ${esc(p.name)}</div>
            <div class="todo-actions">${p.reasons.map((r) => pill(reasonTone(r), r)).join("")}</div>
            ${p.blocker ? `<div class="blocker-text">Blocker: ${esc(p.blocker)}</div>` : ""}
            ${state.summary.byProject[p.code]?.open ? `<div><wa-button size="s" appearance="outlined" href="#/inbox">🙋 ดู todo ${state.summary.byProject[p.code]!.open}</wa-button></div>` : ""}
          </div>
        </div>`,
        )
        .join("")}
    </div>`;
}

function reasonTone(reason: string) {
  return reason === "Blocked" ? "danger" : "warning";
}

/* ===== Actions ===== */

async function act(path: string, body: unknown) {
  try {
    const res = await api<{ request: InboxRequest; agent: { name: string } | null }>(path, body);
    if (res.request.status === "done") {
      ctx.toast(res.agent ? `แจ้ง ${res.agent.name} แล้ว — ทำงานต่อได้` : `เสร็จแล้ว: ${res.request.title}`);
    }
  } catch (err) {
    ctx.toast(err instanceof Error ? err.message : String(err));
  }
  await refresh();
}

function onClick(e: MouseEvent) {
  const el = (e.target as HTMLElement).closest<HTMLElement>(
    "[data-inbox-option],[data-inbox-changes],[data-inbox-copy],[data-inbox-add]",
  );
  if (!el) return;
  const d = el.dataset;
  if (d.inboxOption) {
    const [id, i] = d.inboxOption.split(":");
    act(`/api/requests/${id}/resolve`, { option: Number(i) });
  } else if (d.inboxChanges) {
    const id = d.inboxChanges;
    ask("ขอแก้แทนการอนุมัติ", { confirmLabel: "ส่งคำขอแก้", input: { label: "ต้องแก้อะไร?" } }).then(
      (changes) => void (changes && act(`/api/requests/${id}/resolve`, { changes })),
    );
  } else if (d.inboxCopy !== undefined) {
    navigator.clipboard?.writeText(d.inboxCopy).then(() => ctx.toast(`คัดลอก ${d.inboxCopy} แล้ว`));
  } else if (d.inboxAdd !== undefined) {
    state.adding = !state.adding;
    ctx.render();
    if (state.adding) requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-inbox-form="add"] [name="title"]')?.focus());
  }
}

function onChange(e: Event) {
  const el = e.target as HTMLInputElement;
  if (el.dataset?.inboxResolve && el.checked) return void act(`/api/requests/${el.dataset.inboxResolve}/resolve`, {});
  const key = el.dataset?.inboxCheck;
  if (!key) return;
  const [id, i] = key.split(":");
  act(`/api/requests/${id}/checklist/${i}`, { done: el.checked });
}

async function onSubmit(e: SubmitEvent) {
  const form = (e.target as HTMLElement).closest<HTMLFormElement>("[data-inbox-form]");
  if (!form) return;
  e.preventDefault();
  const data = new FormData(form);
  const text = (k: string) => String(data.get(k) ?? "").trim();
  if (form.dataset.inboxForm === "answer") {
    if (text("answer")) await act(`/api/requests/${form.dataset.id}/resolve`, { answer: text("answer") });
    return;
  }
  if (!form.reportValidity()) return;
  try {
    const project = text("project");
    await api("/api/requests", { title: text("title"), detail: text("detail"), project: project && project !== NONE ? project : undefined });
    state.adding = false;
    ctx.toast("เพิ่ม todo แล้ว");
  } catch (err) {
    ctx.toast(err instanceof Error ? err.message : String(err));
  }
  await refresh();
}

/* ===== Helpers ===== */

/** `<wa-option value="">` cannot be chosen, so "no ระบบ" gets a value of its own. */
const NONE = "__none";

function ago(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return "เมื่อสักครู่";
  if (s < 3600) return `${Math.floor(s / 60)} นาทีที่แล้ว`;
  if (s < 86400) return `${Math.floor(s / 3600)} ชม.ที่แล้ว`;
  return `${Math.floor(s / 86400)} วันที่แล้ว`;
}

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
