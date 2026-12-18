import type { PublishedChange } from "../src/core/changes.ts";
import {
  PICK_STEP_LABELS,
  PICK_STEPS,
  prNeedsFix,
  type PrState,
  type Project,
  type QueueView,
  type ReviewNext,
  type Ticket,
  type TicketPr,
} from "../src/core/domain.ts";
import { ask, pill, toast, type Tone } from "./kit.ts";
import { ApiError, api, esc } from "./format.ts";
import { SERVER_MACHINE, type RunPlacement, type RunTarget } from "../src/core/machine-domain.ts";
import { machineLabel } from "./machines.ts";

/**
 * คิว tab: running pick-task sessions, the queue and PRs waiting for review,
 * plus the pieces the ระบบ page embeds (step bar, PR pill, "หยิบ Ticket นี้").
 * Talks only to the REST adapter.
 */

export type QueueContext = {
  render(): void;
  /** Re-render for a pushed change; waits while the owner is typing or dragging. */
  liveRender(): void;
  /** Called after the owner picks a Ticket, so the open ระบบ page can refetch. */
  picked(ticket: Ticket): void;
};

const state = {
  view: null as QueueView | null,
  error: "",
};

let ctx: QueueContext;

export const queueViews = [
  {
    id: "queue",
    label: "คิว",
    render: renderQueue,
    badge: () => state.view?.queued.filter((t) => !t.blocked).length ?? 0,
  },
];

/* ===== Data ===== */


async function refresh(live = false) {
  try {
    state.view = await api<QueueView>("/api/queue");
    state.error = "";
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err);
  }
  if (live) ctx.liveRender();
  else ctx.render();
}

export function initQueue(context: QueueContext) {
  ctx = context;
  document.addEventListener("click", onClick);
  refresh();
}

/** Ticket moves, step / PR reports and ระบบ edits all change the queue; refetch once. */
let refetch: ReturnType<typeof setTimeout> | undefined;
export function onQueueChange(change: PublishedChange) {
  if (!/^(ticket|pr|project)\./.test(change.type)) return;
  clearTimeout(refetch);
  refetch = setTimeout(() => refresh(true), 50);
}

export function resyncQueue() {
  refresh(true);
}

/* ===== หยิบ Ticket นี้ ===== */

/**
 * The owner picks a Ticket: the board moves it to in-progress and records
 * `/pick-task <ref>`; the command is shown to copy into a herdr tab.
 * Returns false when the board refused (blocked, not queued).
 */
export async function pickTicket(ref: string): Promise<boolean> {
  let result: { ticket: Ticket; command: string };
  try {
    result = await api(`/api/tickets/${encodeURIComponent(ref)}/pick`, { body: {} });
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), "danger");
    return false;
  }
  showCommand(`หยิบ ${result.ticket.ref} แล้ว`, result.command, "เปิด herdr tab ใหม่ใน repo ของระบบนี้ แล้ววางคำสั่งนี้");
  ctx.picked(result.ticket);
  refresh(true);
  return true;
}

/* ===== รัน (ADR-0006) ===== */

/** Refs whose start is on its way, so a re-render keeps the button busy. */
const startingRuns = new Set<string>();

/** May the owner press รัน now? Same rules as the board, which has the last word. */
function canRun(t: Ticket): boolean {
  // A lost run has not ended: its machine may still be working on it.
  if (t.run?.state === "running" || t.run?.state === "lost" || t.quotaStop || t.blocked) return false;
  return t.status === "queued" || t.status === "in-progress" || (t.status === "in-review" && prNeedsFix(t));
}

/** "รัน" / "รันอีกครั้ง" / what it fixes in the PR, or "" when the Ticket cannot run now. Lists use the ghost look ("filled"): one primary button per screen (DESIGN.md). */
export function runButton(t: Ticket, look: "accent" | "filled" = "accent"): string {
  if (!canRun(t)) return "";
  const busy = startingRuns.has(t.ref);
  const label = t.pr?.state === "DIRTY" ? "รันแก้ conflict" : prNeedsFix(t) ? "รันแก้ตามรีวิว" : t.run ? "รันอีกครั้ง" : "รัน";
  return `<wa-button size="s" variant="brand" appearance="${look}" data-run="${esc(t.ref)}" ${t.status === "in-progress" && !t.run ? "data-run-unknown" : ""} ${busy ? "loading" : ""}><wa-icon slot="start" name="play"></wa-icon>${label}</wa-button>`;
}

/** Where the latest run stands; "" for a Ticket never run from the board. */
export function runStatus(t: Ticket): string {
  const r = t.run;
  if (!r) return "";
  const at = (iso: string) => new Date(iso).toLocaleString("th-TH", { dateStyle: "short", timeStyle: "short" });
  // Which machine it ran on; left out for the server so a board with one machine reads as before.
  const where = r.machine === SERVER_MACHINE ? "" : ` · ${esc(machineLabel(r.machine))}`;
  if (r.state === "running") return `<div class="run-state">${pill("brand", "OpenCode กำลังทำ", { dot: true })} <span class="muted small">เริ่ม ${at(r.startedAt)}${where}</span></div>`;
  if (r.state === "lost") {
    // Not ended, not known to be going: only that machine's runner can say (ADR-0007).
    return `<div class="run-state">${pill("warning", "ขาดการติดต่อ", { dot: true })} <span class="muted small">ขาดการติดต่อกับ${esc(machineLabel(r.machine))} ตั้งแต่ ${at(r.lostSince ?? r.startedAt)} · เริ่มรัน ${at(r.startedAt)}</span></div>
      <div class="muted small">งานอาจยังเดินอยู่บนเครื่องนั้น — บอร์ดจะรู้ผลเมื่อตัวรันของเครื่องกลับมาต่อ (ถ้าเครื่องไม่กลับมาแล้ว ถอดเครื่องในหน้า Agents เพื่อปิดการรันนี้)</div>`;
  }
  const waiting = t.status === "in-progress" || t.status === "queued";
  if (!waiting) return `<div class="run-state"><span class="muted small">OpenCode รันจบ ${at(r.endedAt!)}${where}</span></div>`;
  const label = r.state === "failed" ? "รันไม่สำเร็จ" : "หยุดกลางทาง";
  return `<div class="run-state">${pill(r.state === "failed" ? "danger" : "warning", label)} <span class="muted small">${at(r.endedAt!)}${where}</span></div>
    ${r.note ? `<div class="run-note small">${esc(r.note)}</div>` : ""}`;
}

/** The command that opens the run's session in OpenCode, with a copy button. */
export function runCommand(t: Ticket): string {
  if (!t.run) return "";
  const where = t.run.machine === SERVER_MACHINE ? "" : ` ของ<b>${esc(machineLabel(t.run.machine))}</b> (session อยู่ที่เครื่องนั้น)`;
  return `<div class="stack-sm"><span class="muted small">เปิดดูหรือคุยต่อใน terminal${where}</span>
    <div class="command-box"><code class="small">${esc(t.run.command)}</code>
    <wa-copy-button value="${esc(t.run.command)}" copy-label="คัดลอกคำสั่ง" success-label="คัดลอกแล้ว"></wa-copy-button></div></div>`;
}

/** Start OpenCode on a Ticket; asks for the repo's folder the first time a ระบบ runs. */
async function runTicket(ref: string, unknown: boolean) {
  if (startingRuns.has(ref)) return;
  if (unknown) {
    const ok = await ask(`${ref} อยู่ในสถานะกำลังทำ แต่บอร์ดไม่ได้เป็นคนรัน ถ้ามี Agent ทำอยู่ที่อื่นจะทำงานซ้ำกัน`, { confirmLabel: "รันเลย" });
    if (ok === null) return;
  }
  startingRuns.add(ref);
  const busy = (on: boolean) => document.querySelectorAll(`[data-run="${CSS.escape(ref)}"]`).forEach((b) => b.toggleAttribute("loading", on));
  busy(true);
  try {
    // Where it can run, and whether there is anything to choose, is the board's rule: ask it.
    const where = await api<RunPlacement>(`/api/tickets/${encodeURIComponent(ref)}/run`);
    const code = where.project;
    let machine: string | null = null;
    if (!where.targets.length) {
      if (!(await ensureRepoPath(code))) return;
    } else if (where.choose) {
      machine = await chooseMachine(ref, code, where.targets);
      if (machine === null) return;
    }
    const result = await api<{ ticket: Ticket }>(`/api/tickets/${encodeURIComponent(ref)}/run`, { body: machine ? { machine } : {} });
    const on = result.ticket.run && result.ticket.run.machine !== SERVER_MACHINE ? ` บน${machineLabel(result.ticket.run.machine)}` : "";
    toast(`OpenCode เริ่มทำ ${ref} แล้ว${on}`, "success");
    ctx.picked(result.ticket);
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), "danger");
  } finally {
    startingRuns.delete(ref);
    busy(false);
    refresh(true);
  }
}

const lastMachineKey = (code: string) => `devboard-run-machine:${code}`;

/** Ask which machine runs it; the one used last for this ระบบ comes preselected. Null = cancelled. */
function chooseMachine(ref: string, code: string, targets: RunTarget[]): Promise<string | null> {
  const usable = targets.filter((t) => t.connected);
  const last = localStorage.getItem(lastMachineKey(code));
  const preset = usable.find((t) => t.name === last)?.name ?? usable[0]?.name ?? "";
  const dialog = document.createElement("wa-dialog") as HTMLElement & { open: boolean };
  dialog.setAttribute("label", `รัน ${ref} ที่เครื่องไหน`);
  dialog.style.setProperty("--width", "440px");
  dialog.innerHTML = `
    <wa-radio-group label="เครื่องที่มี repo ของ ${esc(code)}" data-run-machine value="${esc(preset)}">
      ${targets
        .map(
          (t) =>
            `<wa-radio value="${esc(t.name)}" ${t.connected ? "" : "disabled"}>${esc(machineLabel(t.name))}${t.name === SERVER_MACHINE ? ' <span class="muted small">เครื่องที่รันบอร์ดนี้</span>' : t.connected ? "" : ' <span class="muted small">ไม่ได้ต่อ</span>'}</wa-radio>`,
        )
        .join("")}
    </wa-radio-group>
    <wa-button slot="footer" appearance="outlined" data-dialog="close">ยกเลิก</wa-button>
    <wa-button slot="footer" variant="brand" data-run-here autofocus><wa-icon slot="start" name="play"></wa-icon>รัน</wa-button>`;
  document.body.append(dialog);
  return new Promise((resolve) => {
    let answer: string | null = null;
    dialog.querySelector("[data-run-here]")!.addEventListener("click", () => {
      const value = (dialog.querySelector("[data-run-machine]") as HTMLElement & { value: string | null }).value;
      if (!value) return;
      answer = value;
      localStorage.setItem(lastMachineKey(code), value);
      dialog.open = false;
    });
    dialog.addEventListener("wa-after-hide", (e) => {
      if (e.target !== dialog) return;
      dialog.remove();
      resolve(answer);
    });
    requestAnimationFrame(() => (dialog.open = true));
  });
}

async function ensureRepoPath(code: string): Promise<boolean> {
  const url = `/api/projects/${encodeURIComponent(code)}`;
  if ((await api<{ project: Project }>(url)).project.repoPath) return true;
  for (;;) {
    const path = await ask(`repo ของ ${code} อยู่ที่ไหนในเครื่องนี้?`, {
      confirmLabel: "บันทึกแล้วรัน",
      input: { label: "path ของ repo", placeholder: "~/Sites/inv-pos" },
    });
    if (path === null) return false;
    try {
      await api(url, { method: "PATCH", body: { repoPath: path } });
      return true;
    } catch (err) {
      if (!(err instanceof ApiError) || err.status !== 400) throw err;
      toast(err.message, "danger");
    }
  }
}

/** A kit dialog with one command and a copy button. */
function showCommand(title: string, command: string, hint: string) {
  const dialog = document.createElement("wa-dialog") as HTMLElement & { open: boolean };
  dialog.setAttribute("label", title);
  dialog.setAttribute("light-dismiss", "");
  dialog.style.setProperty("--width", "480px");
  dialog.innerHTML = `
    <div class="stack-sm">
      <p class="muted small">${esc(hint)}</p>
      <div class="command-box">
        <code data-command>${esc(command)}</code>
        <wa-copy-button value="${esc(command)}" copy-label="คัดลอกคำสั่ง" success-label="คัดลอกแล้ว"></wa-copy-button>
      </div>
    </div>
    <wa-button slot="footer" variant="brand" data-dialog="close" autofocus>เสร็จ</wa-button>`;
  document.body.append(dialog);
  dialog.addEventListener("wa-after-hide", (e) => e.target === dialog && dialog.remove());
  requestAnimationFrame(() => (dialog.open = true));
}

function onClick(e: MouseEvent) {
  const target = e.target as HTMLElement;
  const pick = target.closest<HTMLElement>("[data-pick]");
  if (pick) {
    void pickTicket(pick.dataset.pick!);
    return;
  }
  const run = target.closest<HTMLElement>("[data-run]");
  if (run) {
    void runTicket(run.dataset.run!, run.hasAttribute("data-run-unknown"));
    return;
  }
  const requeue = target.closest<HTMLElement>("[data-requeue]");
  if (requeue) {
    void requeueTicket(requeue.dataset.requeue!);
    return;
  }
  if (target.closest("[data-run-queue]")) {
    showCommand(
      "คำสั่ง /run-task-queue",
      "/run-task-queue",
      "รันใน repo ที่ตั้ง .claude/task-queue.md เป็น kind: devboard — หยิบใบบนสุดที่ไม่ถูกบล็อก แล้วเปิด herdr tab ให้ /pick-task ทีละใบ",
    );
  }
}

/* ===== Pieces other views embed ===== */

/** pick-task's step bar for a running Ticket. */
/**
 * pick-task's steps as a segmented bar (spec story 25: worktree → TDD → … → CI):
 * steps before the current one are done, the current one is lit, the rest wait.
 * A quota stop marks the current step as stopped instead of running.
 */
export function stepBar(t: Ticket): string {
  const total = PICK_STEPS.length;
  const current = t.step ? PICK_STEPS.indexOf(t.step) : -1;
  const segments = PICK_STEPS.map((step, i) => {
    const state = i < current ? "done" : i === current ? (t.quotaStop ? "stopped" : "current") : "pending";
    const word = { done: "เสร็จแล้ว", current: "กำลังทำ", stopped: "หยุดเพราะโควตา", pending: "ยังไม่ถึง" }[state];
    return `<li class="seg is-${state}" title="${esc(`${PICK_STEP_LABELS[step]} — ${word}`)}"${state === "current" || state === "stopped" ? ' aria-current="step"' : ""}><span class="sr-only">${esc(`${PICK_STEP_LABELS[step]}: ${word}`)}</span></li>`;
  }).join("");
  const caption = t.step
    ? `${t.quotaStop ? '<wa-icon name="gauge"></wa-icon> หยุดเพราะโควตา ที่' : "ขั้นตอน"} ${current + 1}/${total}: <span class="fg">${esc(PICK_STEP_LABELS[t.step])}</span>`
    : "ยังไม่มี Agent รายงานว่าเริ่มทำ";
  return `<div class="step-bar">
    <ol class="step-segs" aria-label="ขั้นตอน pick-task ของ ${esc(t.ref)}">${segments}</ol>
    <div class="muted small">${caption}</div>
  </div>`;
}

const PR_TONE: Record<PrState, Tone> = { OPEN: "brand", DIRTY: "danger", CHANGES_REQUESTED: "warning", MERGED: "success" };

/** "PR #41 DIRTY" pill, linking to the PR when its URL is known. */
export function prPill(pr: TicketPr | null): string {
  if (!pr) return "";
  const tag = pill(PR_TONE[pr.state], `PR #${pr.number} ${pr.state}`);
  return pr.url ? `<a class="badge-link" href="${esc(pr.url)}" target="_blank" rel="noreferrer">${tag}</a>` : tag;
}

/** "เปิด staging" for a Ticket waiting for the owner's UAT (ADR-0008); a link only when it is a URL. */
export function stagingLink(staging: string | undefined): string {
  if (!staging) return "";
  const tag = pill("brand", "เปิด staging", { icon: "arrow-right" });
  return /^https?:\/\//i.test(staging)
    ? `<a class="badge-link" href="${esc(staging)}" target="_blank" rel="noreferrer" title="${esc(staging)}">${tag}</a>`
    : `<span title="staging: ${esc(staging)}">${tag}</span>`;
}

const NEXT_LABEL: Record<ReviewNext, string> = {
  "fix-conflict": "รอแก้ conflict",
  "address-review": "รอแก้ตามรีวิว",
  "owner-review": "รอคุณรีวิว",
  close: "merge แล้ว — ปิด Ticket เป็นเสร็จ",
  "no-pr": "ยังไม่มี PR",
};

/* ===== คิว tab ===== */

function renderQueue(): string {
  if (state.error) return `<div class="panel empty"><h2>โหลดคิวไม่สำเร็จ</h2><p class="muted">${esc(state.error)}</p></div>`;
  if (!state.view) return `<div class="panel empty"><wa-spinner aria-hidden="true"></wa-spinner><p class="muted">กำลังโหลดคิว…</p></div>`;
  const { running, queued, review, staging, quotaStopped } = state.view;
  return `
    <div class="stack queue">
      <div class="feed-bar">
        <p class="muted small">Ticket ที่อนุมัติแล้วจากทุกระบบ · กด "รัน" เพื่อให้ OpenCode ทำจนเปิด PR (ทีละงานต่อระบบ)</p>
        <wa-button size="s" appearance="outlined" data-run-queue>คำสั่ง /run-task-queue</wa-button>
      </div>

      <section class="stack-sm" aria-label="กำลังทำ">
        <h3 class="group-title muted">กำลังทำ · ${running.length}</h3>
        ${
          running.length
            ? `<div class="run-grid">${running.map(runningCard).join("")}</div>`
            : `<div class="panel empty-sm muted">ยังไม่มีงานที่ทำอยู่ — กด "รัน" ที่ Ticket ด้านล่าง</div>`
        }
      </section>

      ${
        quotaStopped.length
          ? `<section class="stack-sm" aria-label="หยุดเพราะโควตา">
        <h3 class="group-title muted"><wa-icon name="gauge"></wa-icon> หยุดเพราะโควตา · ${quotaStopped.length}</h3>
        <div class="panel queue-list">${quotaStopped.map(quotaRow).join("")}</div>
      </section>`
          : ""
      }

      <section class="stack-sm" aria-label="ในคิว">
        <h3 class="group-title muted">ในคิว · ${queued.length}</h3>
        <div class="panel queue-list">
          ${queued.map(queuedRow).join("") || `<div class="empty-sm muted">คิวว่าง</div>`}
        </div>
      </section>

      <section class="stack-sm" aria-label="รอรีวิว PR">
        <h3 class="group-title muted">รอรีวิว PR · ${review.length}</h3>
        <div class="panel queue-list">
          ${review.map(reviewRow).join("") || `<div class="empty-sm muted">ไม่มี PR ค้าง</div>`}
        </div>
      </section>

      ${
        staging.length
          ? `<section class="stack-sm" aria-label="รอทดสอบบน staging">
        <h3 class="group-title muted">รอทดสอบบน staging · ${staging.length}</h3>
        <div class="panel queue-list">${staging.map(stagingRow).join("")}</div>
      </section>`
          : ""
      }
    </div>`;
}

function refLink(t: Ticket): string {
  return `<a class="mono ref-link" href="#/p/${encodeURIComponent(t.project)}"><b>${esc(t.ref)}</b></a>`;
}

function runningCard(t: Ticket): string {
  const where = [t.by, t.tab, t.model].filter(Boolean).map(esc).join(" · ");
  return `
    <article class="panel run-card">
      <div class="run-head">${refLink(t)}<span class="run-title">${esc(t.title)}</span></div>
      ${where ? `<div class="muted small">${where}</div>` : ""}
      ${stepBar(t)}
      ${runStatus(t)}
      <div class="run-foot muted small">
        ${t.branch ? `<code>${esc(t.branch)}</code>` : "<span>ยังไม่รายงาน branch</span>"}
        ${prPill(t.pr)}
        ${runButton(t, "filled")}
      </div>
    </article>`;
}

function queuedRow(t: QueueView["queued"][number]): string {
  const planner = t.plannedBy === "owner" ? "คุณ" : t.plannedBy;
  return `
    <div class="queue-row ${t.blocked ? "is-blocked" : ""}">
      ${pill(t.priority === "P1" ? "danger" : t.priority === "P2" ? "warning" : "neutral", t.priority)}
      ${refLink(t)}
      <span class="queue-title">${esc(t.title)}</span>
      ${t.run ? runStatus({ ...t, run: { ...t.run, note: "" } }) : ""}
      <span class="muted small">วางแผนโดย ${esc(planner)}</span>
      ${
        t.blocked
          ? `<span class="muted small" title="Blocked by ${esc(t.blockedBy.join(", "))}"><wa-icon name="link"></wa-icon> รอ ${esc(t.waitingOn.join(", "))}</span>`
          : `<wa-button size="s" appearance="plain" data-pick="${esc(t.ref)}" title="ย้ายเป็นกำลังทำ แล้วคัดลอกคำสั่งไปรันเอง">หยิบไปรันเอง</wa-button>${runButton(t, "filled")}`
      }
    </div>`;
}

function quotaRow(t: Ticket): string {
  return `
    <div class="queue-row">
      ${refLink(t)}
      <span class="queue-title">${esc(t.title)}</span>
      ${t.status === "in-review" ? pill("neutral", "in-review") : ""}
      <span class="muted small quota-note" title="${esc(t.quotaStop?.note ?? "")}">${esc(t.quotaStop?.note ?? "")}</span>
      ${requeueButton(t.ref)}
    </div>`;
}

/** "ใส่กลับเข้าคิว" for a Ticket stopped for quota; handled here for every view. */
export function requeueButton(ref: string, label = "ใส่กลับเข้าคิว"): string {
  return `<wa-button size="s" variant="brand" appearance="outlined" data-requeue="${esc(ref)}"><wa-icon slot="start" name="gauge"></wa-icon>${esc(label)}</wa-button>`;
}

async function requeueTicket(ref: string) {
  try {
    const { ticket } = await api<{ ticket: Ticket }>(`/api/tickets/${encodeURIComponent(ref)}/requeue`, { body: {} });
    toast(ticket.status === "queued" ? `ใส่ ${ticket.ref} กลับเข้าคิวแล้ว` : `${ticket.ref} กลับไปรอรอบหน้าของคิว (in-review)`, "success");
    ctx.picked(ticket);
    refresh(true);
  } catch (err) {
    toast(err instanceof Error ? err.message : String(err), "danger");
  }
}

/** Merged and waiting for the owner to try it on staging: ผ่าน / ขอแก้ is the UAT todo in รอคุณ. */
function stagingRow(t: QueueView["staging"][number]): string {
  return `
    <div class="queue-row">
      ${refLink(t)}
      <span class="queue-title">${esc(t.title)}</span>
      ${prPill(t.pr)}
      ${stagingLink(t.staging)}
      <span class="small waiting-text">รอคุณทดสอบ — ผ่าน / ขอแก้ ที่ todo ในรอคุณ</span>
    </div>`;
}

function reviewRow(t: QueueView["review"][number]): string {
  return `
    <div class="queue-row">
      ${refLink(t)}
      <span class="queue-title">${esc(t.title)}</span>
      ${prPill(t.pr)}
      ${t.by ? `<span class="muted small">${esc(t.by)}</span>` : ""}
      <span class="small ${t.next === "owner-review" ? "waiting-text" : "muted"}">${NEXT_LABEL[t.next]}</span>
      ${runButton(t, "filled")}
    </div>`;
}

