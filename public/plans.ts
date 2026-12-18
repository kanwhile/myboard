import type { PublishedChange } from "../src/core/changes.ts";
import { PRIORITIES, type Ticket } from "../src/core/domain.ts";
import type { Plan } from "../src/core/plan-domain.ts";
import { createRenderGuard } from "./live.ts";
import { ask, avatar, fromOptionValue, optionValue, pill, toast } from "./kit.ts";
import { api, errorText, esc, latestOnly } from "./format.ts";

/**
 * แผนจาก OpenBot: the marigold "ส่งแผน" bar on the Command Center and on a
 * ระบบ page, the review dialog (edit, reorder, remove, approve, send back)
 * and the approve button under each draft. Talks only to the REST adapter.
 */

export type PlansContext = {
  /** Re-render for a pushed change; waits while the owner is typing. */
  liveRender(): void;
};

const state = {
  plans: [] as Plan[],
  openId: null as number | null,
  /** Drafts ticked in the review dialog; new drafts start ticked. */
  selected: new Set<string>(),
  seen: new Set<string>(),
  /** Drafts whose title / AC / priority / Blocked by are open for editing (the ✎ button). */
  editing: new Set<string>(),
};

let ctx: PlansContext;
let dialog: HTMLElement & { open: boolean };
let renderDialogLive: () => void;

/* ===== Data ===== */

/** Plans waiting for the owner's review: each is a sheet in the รอคุณ pile (pile.ts). */
export const pendingPlans = () => state.plans.filter((p) => p.status === "pending");

/** Run after every refetch (the pile checks whether its front sheet was closed elsewhere). */
const refreshed: (() => void)[] = [];
export function onPlansRefreshed(fn: () => void) {
  refreshed.push(fn);
}


const beginRefresh = latestOnly();

async function refresh() {
  const newest = beginRefresh();
  try {
    const { plans } = await api<{ plans: Plan[] }>("/api/plans");
    if (!newest()) return;
    state.plans = plans;
  } catch {
    return; // keep what is shown; the next change or resync tries again
  }
  for (const d of state.plans.flatMap(drafts)) {
    if (!state.seen.has(d.ref)) state.selected.add(d.ref);
    state.seen.add(d.ref);
  }
  for (const fn of refreshed) fn();
  ctx.liveRender();
  if (state.openId !== null) {
    if (!openPlan()) {
      dialog.open = false;
    } else renderDialogLive();
  }
}

/** Ticket edits change drafts; plan changes move the bar. One write pushes several changes, so refetch once. */
let refetch: ReturnType<typeof setTimeout> | undefined;
export function onPlanChange(change: PublishedChange) {
  if (!change.type.startsWith("plan.") && !change.type.startsWith("ticket.")) return;
  clearTimeout(refetch);
  refetch = setTimeout(refresh, 50);
}

export function resyncPlans() {
  refresh();
}

export function initPlans(context: PlansContext) {
  ctx = context;
  dialog = document.createElement("wa-dialog") as typeof dialog;
  dialog.id = "planDialog";
  dialog.setAttribute("label", "ตรวจแผน");
  dialog.style.setProperty("--width", "820px");
  document.body.append(dialog);
  renderDialogLive = createRenderGuard(() => dialog, () => dialog.open && renderDialog());
  dialog.addEventListener("wa-after-hide", (e) => {
    if (e.target === dialog) state.openId = null;
  });
  dialog.addEventListener("change", onDialogChange);
  // The dialog belongs to the page it was opened on: leaving that page (back, a link, a typed URL) closes it.
  window.addEventListener("hashchange", () => {
    if (dialog.open && location.hash !== openedOn) dialog.open = false;
  });
  document.addEventListener("click", onClick);
  refresh();
}

const drafts = (plan: Plan) => plan.tickets.filter((t) => t.status === "draft");
const openPlan = () => state.plans.find((p) => p.id === state.openId);
const agentName = (plan: Plan) => plan.agent?.name ?? "Agent";

/* ===== Pieces other views embed ===== */

/** The "OpenBot ส่งแผน" bars: every open plan, or only those of one ระบบ. */
export function renderPlanBars(code?: string): string {
  const plans = state.plans.filter((p) => !code || p.project === code);
  if (!plans.length) return "";
  return `<div class="plan-bars">${plans.map(planBar).join("")}</div>`;
}

/** Open plans of one ระบบ (the ระบบ page's "รอคุณในระบบนี้" box). */
export function projectPlans(code: string): Plan[] {
  return state.plans.filter((p) => p.project === code);
}

function planBar(plan: Plan): string {
  const n = drafts(plan).length;
  const revising = plan.status === "revising";
  return `
    <wa-card class="plan-bar" data-plan-bar="${plan.id}">
      <div class="plan-bar-body">
        <div class="plan-bar-text">
          <div class="plan-bar-title"><wa-icon name="clipboard"></wa-icon> ${esc(agentName(plan))} ส่งแผน${plan.newProject ? "ระบบใหม่" : ""}: ${esc(plan.title)}</div>
          <div class="plan-bar-sub">
            <b class="mono">${esc(plan.project)}</b> · ${n} Tickets รอตรวจ${plan.note ? ` · ${esc(plan.note)}` : ""} · ${ago(plan.updatedAt)}
            ${revising ? ` · <span class="plan-bar-revising"><wa-spinner aria-hidden="true"></wa-spinner> ส่งกลับให้ ${esc(agentName(plan))} แก้แล้ว รอฉบับแก้</span>` : ""}
          </div>
        </div>
        <wa-button size="s" class="plan-bar-btn" data-open-plan="${plan.id}">ตรวจแผน →</wa-button>
      </div>
    </wa-card>`;
}

/** Approve button under a draft in the ระบบ page's ต้องทำ column. */
export function draftApproveButton(t: Ticket): string {
  return `<wa-button size="s" appearance="outlined" class="draft-approve" data-approve-draft="${esc(t.ref)}" data-plan="${t.planId ?? ""}">
            <wa-icon slot="start" name="check"></wa-icon>อนุมัติ ${esc(t.ref)} เข้าคิว
          </wa-button>`;
}

/* ===== Review dialog ===== */

/** The hash of the page the dialog was opened on. */
let openedOn = "";

function openReview(id: number) {
  state.openId = id;
  openedOn = location.hash;
  if (!openPlan()) return;
  renderDialog();
  dialog.open = true;
}

function renderDialog() {
  const plan = openPlan();
  if (!plan) return;
  const list = drafts(plan);
  const chosen = list.filter((t) => state.selected.has(t.ref)).length;
  const who = agentName(plan);
  const revising = plan.status === "revising";
  // A re-render (✎, a ticked draft, a pushed change) keeps the comment being written.
  const comment = dialog.querySelector<HTMLElement & { value: string }>("[data-plan-comment]")?.value ?? "";
  dialog.setAttribute("label", "ตรวจแผน");
  dialog.innerHTML = `
    <div class="plan-dialog">
      <header class="plan-sheet-head">
        <div class="row">
          ${avatar(plan.agent?.kind ?? "custom", { name: who })}
          <b>${esc(who)}</b>
          <span class="muted small">ส่งแผน${plan.newProject ? "ระบบใหม่" : ""} · ${ago(plan.createdAt)}${plan.updatedAt !== plan.createdAt ? ` · แก้ล่าสุด ${ago(plan.updatedAt)}` : ""} · ${roundLabel(plan)}</span>
          <span class="grow"></span>
          ${pill("neutral", `${plan.project}${plan.newProject ? " · ระบบใหม่ เฟส Idea" : ""}`)}
        </div>
        <h2>${esc(plan.title)}</h2>
        ${plan.note ? `<p class="plan-sheet-note">${esc(plan.note)}</p>` : ""}
        ${
          plan.feedback
            ? `<div class="plan-sheet-feedback"><span class="muted">ความเห็นล่าสุดของคุณ:</span> <span class="serif">"${esc(plan.feedback)}"</span>
                ${revising ? pill("warning", `รอ ${who} แก้`) : pill("success", "แก้แล้ว")}</div>`
            : ""
        }
      </header>
      <div class="plan-list" role="list" aria-label="Draft ${list.length} ใบ">
        ${list.map((t, i) => draftRow(plan, t, i, list.length)).join("") || '<p class="muted plan-empty">ไม่มี draft เหลือ</p>'}
      </div>
    </div>
    <div slot="footer" class="plan-sticky">
      <wa-textarea name="comment" data-plan-comment class="grow sr-label" label="ความเห็นถึง ${esc(who)}" rows="1" resize="auto" value="${esc(comment)}"
        placeholder="ขอแก้อะไร (ถ้ามี) — ${esc(who)} จะได้รับและแก้แผนส่งมาใหม่"></wa-textarea>
      <wa-button appearance="outlined" data-plan-send-back>ขอแก้แทนการอนุมัติ</wa-button>
      ${
        chosen && chosen < list.length
          ? `<wa-button appearance="outlined" data-plan-approve="selected">อนุมัติที่เลือก (${chosen})</wa-button>`
          : ""
      }
      <wa-button variant="brand" data-plan-approve="all" ${list.length ? "" : "disabled"}><wa-icon slot="start" name="check"></wa-icon>อนุมัติทั้งหมดเข้าคิว</wa-button>
    </div>`;
}

function draftRow(plan: Plan, t: Ticket, i: number, n: number): string {
  const r = esc(t.ref);
  const editing = state.editing.has(t.ref);
  const meta = [
    `<span class="mono">${r}</span>`,
    pill("neutral", t.priority),
    t.ac.length ? `<span>AC ${t.ac.length} ข้อ</span>` : "",
    t.blockedBy.length ? `<span>รอ <span class="mono">${esc(t.blockedBy.join(", "))}</span></span>` : "",
  ].filter(Boolean);
  return `
    <section class="plan-draft" role="listitem" data-draft="${r}" aria-label="${r} ${esc(t.title)}">
      <wa-checkbox class="plan-draft-pick" data-plan-select="${r}" ${state.selected.has(t.ref) ? "checked" : ""}><span class="sr-only">เลือก ${r}</span></wa-checkbox>
      <span class="plan-draft-num" aria-hidden="true">${i + 1}</span>
      <div class="plan-draft-main">
        ${
          editing
            ? `<div class="plan-draft-edit">
                <div class="plan-draft-top">
                  <wa-input size="s" class="grow" label="ชื่อ" data-plan-field="title" value="${esc(t.title)}"></wa-input>
                  <wa-select size="s" class="plan-priority" label="Priority" data-plan-field="priority" value="${optionValue(t.priority)}">
                    ${PRIORITIES.map((p) => `<wa-option value="${optionValue(p)}">${p}</wa-option>`).join("")}
                  </wa-select>
                </div>
                <div class="plan-draft-grid">
                  <wa-textarea size="s" rows="2" resize="auto" label="Acceptance criteria (บรรทัดละข้อ)" data-plan-field="ac"
                    value="${esc(t.ac.map((a) => a.text).join("\n"))}"></wa-textarea>
                  <wa-input size="s" class="code-input" label="Blocked by" data-plan-field="blockedBy"
                    value="${esc(t.blockedBy.join(", "))}" placeholder="เช่น ${esc(plan.project)}-1"></wa-input>
                </div>
              </div>`
            : `<h4>${esc(t.title)}</h4>`
        }
        ${t.detail ? `<p class="plan-draft-detail">${esc(t.detail)}</p>` : ""}
        <div class="plan-draft-meta muted small">${meta.join("")}</div>
      </div>
      <div class="plan-draft-tools">
        <wa-button size="s" appearance="plain" title="เลื่อน ${r} ขึ้น" data-plan-move="-1" ${i === 0 ? "disabled" : ""}><wa-icon name="arrow-up" label="เลื่อน ${r} ขึ้น"></wa-icon></wa-button>
        <wa-button size="s" appearance="plain" title="เลื่อน ${r} ลง" data-plan-move="1" ${i === n - 1 ? "disabled" : ""}><wa-icon name="arrow-down" label="เลื่อน ${r} ลง"></wa-icon></wa-button>
        <wa-button size="s" appearance="${editing ? "filled" : "plain"}" title="${editing ? "เสร็จการแก้" : "แก้"} ${r}" data-plan-edit aria-pressed="${editing}"><wa-icon name="${editing ? "check" : "pen"}" label="${editing ? "เสร็จการแก้" : "แก้"} ${r}"></wa-icon></wa-button>
        <wa-button size="s" appearance="plain" variant="danger" title="ลบ ${r}" data-plan-remove><wa-icon name="xmark" label="ลบ ${r}"></wa-icon></wa-button>
      </div>
    </section>`;
}

async function act(fn: () => Promise<unknown>, done?: string) {
  try {
    await fn();
    if (done) toast(done, "success");
  } catch (err) {
    toast(errorText(err), "danger");
  }
  await refresh();
}

function onDialogChange(e: Event) {
  const el = e.target as HTMLElement & { value: string; checked: boolean };
  const row = el.closest<HTMLElement>("[data-draft]");
  if (!row) return;
  const ref = row.dataset.draft!;
  if (el.dataset.planSelect !== undefined) {
    if (el.checked) state.selected.add(ref);
    else state.selected.delete(ref);
    return renderDialog();
  }
  const field = el.dataset.planField;
  if (!field) return;
  const ticket = openPlan()?.tickets.find((t) => t.ref === ref);
  let value: unknown = el.value;
  if (field === "priority") value = fromOptionValue(el.value);
  if (field === "blockedBy") value = el.value.split(",").map((s) => s.trim()).filter(Boolean);
  if (field === "ac") {
    value = el.value
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((text) => ({ text, done: ticket?.ac.find((a) => a.text === text)?.done ?? false }));
  }
  act(() => api(`/api/tickets/${encodeURIComponent(ref)}`, { method: "PATCH", body: { [field]: value } }));
}

function onClick(e: MouseEvent) {
  const el = (e.target as HTMLElement).closest<HTMLElement & { disabled?: boolean }>(
    "[data-open-plan],[data-approve-draft],[data-plan-move],[data-plan-edit],[data-plan-remove],[data-plan-approve],[data-plan-send-back]",
  );
  if (!el || el.disabled) return;
  const d = el.dataset;
  if (d.openPlan) return openReview(Number(d.openPlan));
  if (d.approveDraft) return approveDraft(d.approveDraft, d.plan ? Number(d.plan) : null);
  const plan = openPlan();
  if (!plan) return;
  const ref = el.closest<HTMLElement>("[data-draft]")?.dataset.draft;
  if (d.planMove && ref) {
    const order = drafts(plan).map((t) => t.ref);
    const i = order.indexOf(ref);
    const j = i + Number(d.planMove);
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j]!, order[i]!];
    return void act(() => api(`/api/plans/${plan.id}/order`, { body: { refs: order } }));
  }
  if (d.planEdit !== undefined && ref) {
    if (state.editing.has(ref)) state.editing.delete(ref);
    else state.editing.add(ref);
    return renderDialog();
  }
  if (d.planRemove !== undefined && ref) {
    return void ask(`ลบ ${ref} ออกจากแผน? (ลบถาวร)`, { confirmLabel: "ลบ", danger: true }).then((ok) => {
      if (ok !== null) act(() => api(`/api/plans/${plan.id}/tickets/${encodeURIComponent(ref)}`, { method: "DELETE" }), `ลบ ${ref} แล้ว`);
    });
  }
  if (d.planApprove) {
    const refs = d.planApprove === "all" ? undefined : drafts(plan).map((t) => t.ref).filter((r) => state.selected.has(r));
    const n = refs?.length ?? drafts(plan).length;
    return void act(() => api(`/api/plans/${plan.id}/approve`, { body: refs ? { refs } : {} }), `อนุมัติ ${n} Tickets เข้าคิวแล้ว`);
  }
  if (d.planSendBack !== undefined) {
    const box = dialog.querySelector<HTMLElement & { value: string; focus(): void }>("[data-plan-comment]")!;
    const comment = box.value.trim();
    if (!comment) {
      toast("พิมพ์ความเห็นก่อนส่งกลับ", "warning");
      return box.focus();
    }
    return void act(async () => {
      await api(`/api/plans/${plan.id}/send-back`, { body: { comment } });
      dialog.open = false;
    }, `ส่งแผนกลับให้ ${agentName(plan)} แก้แล้ว`);
  }
}

function approveDraft(ref: string, planId: number | null) {
  // A draft added by hand has no plan: approving it is just moving it to the queue.
  const call = planId
    ? () => api(`/api/plans/${planId}/approve`, { body: { refs: [ref] } })
    : () => api(`/api/tickets/${encodeURIComponent(ref)}`, { method: "PATCH", body: { status: "queued" } });
  act(call, `${ref} เข้าคิวแล้ว`);
}

/* ===== Helpers ===== */

/** "รอบที่ N": 1 for the first send, +1 each time the Agent answers a send-back. */
export function roundLabel(plan: Plan): string {
  return `รอบที่ ${plan.round}`;
}

function ago(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (min < 1) return "เมื่อครู่";
  if (min < 60) return `${min} นาทีที่แล้ว`;
  const h = Math.round(min / 60);
  return h < 24 ? `${h} ชม.ที่แล้ว` : `${Math.round(h / 24)} วันที่แล้ว`;
}

