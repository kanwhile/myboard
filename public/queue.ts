import type { PublishedChange } from "../src/core/changes.ts";
import {
  prNeedsFix,
  type CiState,
  type PrState,
  type Project,
  type QueueView,
  type ReviewNext,
  type Ticket,
  type TicketPr,
} from "../src/core/domain.ts";
import { ask, avatar, hl, meaningPill, pageHead, pill, stepBar, toast, type Tone } from "./kit.ts";
import { kindOf } from "./drawer.ts";
import { ApiError, api, errorText, esc, latestOnly } from "./format.ts";
import { SERVER_MACHINE, type RunPlacement, type RunTarget } from "../src/core/machine-domain.ts";
import { machineLabel } from "./machines.ts";
import { CI_LABEL, CI_MEANING } from "./meaning.ts";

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
  /** The side bar's "วันนี้": Tickets that moved to done / in-review today. Null until counted. */
  today: null as { done: number; reviewed: number } | null,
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


const beginRefresh = latestOnly();

async function refresh(live = false) {
  const newest = beginRefresh();
  try {
    const [view, today] = await Promise.all([api<QueueView>("/api/queue"), countToday().catch(() => null)]);
    if (!newest()) return;
    state.view = view;
    state.today = today;
    state.error = "";
  } catch (err) {
    if (!newest()) return;
    state.error = errorText(err);
  }
  if (live) ctx.liveRender();
  else ctx.render();
}

/** Tickets of every ระบบ that moved to done / in-review since midnight, from their history. */
async function countToday(): Promise<{ done: number; reviewed: number }> {
  const { projects } = await api<{ projects: Project[] }>("/api/projects");
  const lists = await Promise.all(
    projects.map((p) => api<{ tickets: Ticket[] }>(`/api/projects/${encodeURIComponent(p.code)}/tickets`).then((r) => r.tickets)),
  );
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const movedToday = (t: Ticket, to: Ticket["status"]) => t.history.some((e) => e.to === to && Date.parse(e.at) >= midnight.getTime());
  const tickets = lists.flat();
  return { done: tickets.filter((t) => movedToday(t, "done")).length, reviewed: tickets.filter((t) => movedToday(t, "in-review")).length };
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
    toast(errorText(err), "danger");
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

/**
 * Does this Ticket get a รัน button? Reads only what the board already says
 * about the Ticket itself (its status, `blocked`, `quotaStop`, its run). Rules
 * that span Tickets or machines (one run per ระบบ, which machine) stay with the
 * board: it says why not in `cannotRun` (`GET /api/tickets/:ref/run`, and on
 * each row of `GET /api/queue`), and answers the run request with the same words.
 */
export function canRun(t: Ticket): boolean {
  // A lost run has not ended: its machine may still be working on it.
  if (t.run?.state === "running" || t.run?.state === "lost" || t.quotaStop || t.blocked) return false;
  return t.status === "queued" || t.status === "in-progress" || (t.status === "in-review" && prNeedsFix(t));
}

/** "รัน" / "รันอีกครั้ง" / what it fixes in the PR, or "" when the Ticket cannot run now. Lists use the ghost look ("filled"): one primary button per screen (DESIGN.md). */
export function runButton(t: Ticket, look: "accent" | "filled" = "accent", size: "s" | "l" = "s"): string {
  if (!canRun(t)) return "";
  const busy = startingRuns.has(t.ref);
  const label = runLabel(t);
  return `<wa-button size="${size}" variant="brand" appearance="${look}" class="${size === "l" ? "run-button" : ""}" data-run="${esc(t.ref)}" ${t.status === "in-progress" && !t.run ? "data-run-unknown" : ""} ${busy ? "loading" : ""}><wa-icon slot="start" name="play"></wa-icon>${label}</wa-button>`;
}

/** What the รัน button says for this Ticket. */
export function runLabel(t: Ticket): string {
  return t.pr?.state === "DIRTY" ? "รันแก้ conflict" : prNeedsFix(t) ? "รันแก้ตามรีวิว" : t.run ? "รันอีกครั้ง" : "รัน";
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
  if (!waiting) return `<div class="run-state"><span class="muted small">OpenCode รันจบ ${at(r.endedAt!)}${where}${r.worktreeRemoved ? " · ลบ worktree แล้ว" : ""}</span></div>`;
  const label = r.state === "failed" ? "รันไม่สำเร็จ" : "หยุดกลางทาง";
  return `<div class="run-state">${pill(r.state === "failed" ? "danger" : "warning", label)} <span class="muted small">${at(r.endedAt!)}${where}</span></div>
    ${r.note ? `<div class="run-note small">${esc(r.note)}</div>` : ""}`;
}

/** The command that opens the run's session in OpenCode, with a copy button. */
export function runCommand(t: Ticket): string {
  if (!t.run) return "";
  // PR merged: the worktree went with it, and the session has no folder to open in (ticket 20).
  if (t.run.worktreeRemoved) return `<span class="muted small">ลบ worktree ของการรันนี้แล้วหลัง merge PR</span>`;
  const where = t.run.machine === SERVER_MACHINE ? "" : ` ของ<b>${esc(machineLabel(t.run.machine))}</b> (session อยู่ที่เครื่องนั้น)`;
  return `<div class="stack-sm"><span class="muted small">เปิดดูหรือคุยต่อใน terminal${where}</span>
    <div class="command-box"><code class="small">${esc(t.run.command)}</code>
    <wa-copy-button value="${esc(t.run.command)}" copy-label="คัดลอกคำสั่ง" success-label="คัดลอกแล้ว"></wa-copy-button></div></div>`;
}

/**
 * Start OpenCode on a Ticket; asks for the repo's folder the first time a ระบบ
 * runs. `machine` = the owner already chose one (the Ticket drawer's picker);
 * otherwise a dialog asks when the board says there is a choice.
 */
export async function runTicket(ref: string, unknown: boolean, chosen?: string) {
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
      machine = chosen ?? (await chooseMachine(ref, code, where.targets));
      if (machine === null) return;
    }
    const result = await api<{ ticket: Ticket }>(`/api/tickets/${encodeURIComponent(ref)}/run`, { body: machine ? { machine } : {} });
    const on = result.ticket.run && result.ticket.run.machine !== SERVER_MACHINE ? ` บน${machineLabel(result.ticket.run.machine)}` : "";
    toast(`OpenCode เริ่มทำ ${ref} แล้ว${on}`, "success");
    ctx.picked(result.ticket);
  } catch (err) {
    toast(errorText(err), "danger");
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

/** pick-task's step bar now lives in the kit (shared by คิว, Agents, วันนี้ and the Ticket drawer). */
export { stepBar };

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

/** "CI ไม่ผ่าน" pill coloured by CI_MEANING; nothing while the board has not read the CI. */
export function ciPill(ci: CiState | null): string {
  return ci ? meaningPill(CI_MEANING[ci], CI_LABEL[ci], { dot: ci === "pending" }) : "";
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
  const head = pageHead({
    eyebrow: `คิว · ${running.length + queued.length} Ticket`,
    title: `Agent ทำอยู่ ${hl("mint", `${running.length} ใบ`)} และมีอีก ${hl("sun", `${queued.length} ใบ`)} รอหยิบ`,
    lede: "Ticket ที่อนุมัติแล้วจากทุกระบบ เรียงตามลำดับที่จะหยิบ",
    size: "m",
  });
  const empty = !running.length && !queued.length && !review.length && !staging.length && !quotaStopped.length;
  const main = empty
    ? `<div class="panel empty queue-empty"><h2>คิวว่าง</h2><p class="muted">ไม่มี Ticket ที่อนุมัติแล้วรอหยิบ ไม่มีงานที่กำลังรัน และไม่มี PR ค้าง — อนุมัติแผนจากกองรอคุณเพื่อเติมคิว</p></div>`
    : `<div class="stack queue-main" data-ticket-list>
        ${running.length ? group("กำลังรัน", running.length, running.map(runningCard).join("")) : ""}
        ${review.length ? group("PR ค้าง", review.length, `<div class="panel queue-list">${review.map(reviewRow).join("")}</div>`) : ""}
        ${staging.length ? group("รอทดสอบบน staging", staging.length, `<div class="panel queue-list">${staging.map(stagingRow).join("")}</div>`) : ""}
        ${quotaStopped.length ? group("หยุดเพราะโควตา", quotaStopped.length, `<div class="panel queue-list">${quotaStopped.map(quotaRow).join("")}</div>`) : ""}
        ${group(
          "รอหยิบ",
          queued.length,
          queued.length
            ? `<div class="panel queue-list">${queued.map(queuedRow).join("")}</div>`
            : `<div class="panel empty-sm muted">คิวว่าง — ไม่มี Ticket รอหยิบ</div>`,
        )}
      </div>`;
  return `
    <div class="page queue-page">
      ${head}
      <div class="queue-layout">
        ${main}
        <aside class="queue-side">${sideBar()}</aside>
      </div>
    </div>`;
}

function group(title: string, count: number, inner: string): string {
  return `<section class="stack-sm" aria-label="${esc(title)}"><h3 class="queue-group">${esc(title)} · ${count}</h3>${inner}</section>`;
}

/** The black box that hands the whole queue to an Agent, then today's numbers. */
function sideBar(): string {
  const today = state.today;
  const rows: [string, string][] = today
    ? [
        ["เสร็จ", `${today.done} Ticket`],
        ["ส่งรีวิว", `${today.reviewed} Ticket`],
        ["หยุดเพราะโควตา", `${state.view?.quotaStopped.length ?? 0}`],
      ]
    : [];
  return `
    <div class="queue-cmd">
      <b>ให้ Agent ทำคิวต่อเอง</b>
      <span class="queue-cmd-hint">หยิบใบบนสุดที่ไม่ถูกบล็อก แล้วเปิด herdr tab ใหม่ให้ ทำทีละใบ</span>
      <code>/run-task-queue</code>
      <wa-button size="s" class="queue-cmd-run" data-run-queue><wa-icon slot="start" name="play"></wa-icon>รัน /run-task-queue</wa-button>
    </div>
    <div class="panel side-card">
      <h4>วันนี้</h4>
      ${
        today
          ? `<dl class="queue-kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`
          : `<span class="muted small">กำลังนับ…</span>`
      }
    </div>`;
}

/** "ทำมา 40 นาที" since the run started, or since the Ticket last moved to in-progress. */
function workedFor(t: Ticket): string {
  const since = t.run?.startedAt ?? [...t.history].reverse().find((e) => e.to === "in-progress")?.at;
  if (!since) return "";
  const min = Math.max(0, Math.round((Date.now() - Date.parse(since)) / 60000));
  return min < 60 ? `ทำมา ${min} นาที` : min < 60 * 24 ? `ทำมา ${Math.floor(min / 60)} ชม. ${min % 60} นาที` : `ทำมา ${Math.floor(min / 1440)} วัน`;
}

/** Where the work happens: the run's เครื่อง, else the herdr tab pick-task reported. */
function whereRuns(t: Ticket): string {
  if (t.run && (t.run.state === "running" || t.run.state === "lost")) return `${machineLabel(t.run.machine)} · opencode run`;
  return t.tab;
}

function runningCard(t: Ticket): string {
  const where = whereRuns(t);
  const time = workedFor(t);
  return `
    <article class="panel queue-session${t.run?.state === "lost" ? " is-lost" : ""}" data-open-ticket="${esc(t.ref)}" tabindex="0" aria-label="${esc(`${t.ref} ${t.title}`)}">
      <div class="row">
        ${t.by ? avatar(kindOf(t.by), { size: "s", name: t.by }) : ""}
        <b>/pick-task ${esc(t.ref)}</b>
        <span class="queue-session-title muted">${esc(t.title)}</span>
        <span class="sp"></span>
        ${where ? `<span class="mono small muted">${esc(where)}</span>` : ""}
      </div>
      <div class="row">${stepBar(t, { compact: true })}${time ? `<span class="step-caption">· ${esc(time)}</span>` : ""}</div>
      ${t.run?.state === "running" ? "" : runStatus(t)}
      <div class="row small muted">
        <span>${[t.branch ? `branch <code>${esc(t.branch)}</code>` : "ยังไม่รายงาน branch", t.pr ? "" : "ยังไม่มี PR", t.run ? "รันจากบอร์ด" : ""].filter(Boolean).join(" · ")}</span>
        ${prPill(t.pr)}${ciPill(t.ci)}
        <span class="sp"></span>
        ${runButton(t, "filled")}
      </div>
    </article>`;
}

/** What the PR waits for, as one pill: รีวิว / ขอแก้ / conflict. */
const NEXT_PILL: Record<ReviewNext, [Tone, string]> = {
  "owner-review": ["warning", "รีวิว"],
  "address-review": ["warning", "ขอแก้"],
  "fix-conflict": ["danger", "conflict"],
  close: ["success", "merge แล้ว"],
  "no-pr": ["neutral", "ยังไม่มี PR"],
};

function reviewRow(t: QueueView["review"][number]): string {
  const [tone, label] = NEXT_PILL[t.next];
  return `
    <div class="queue-row is-slim" data-open-ticket="${esc(t.ref)}" tabindex="0" title="${esc(NEXT_LABEL[t.next])}">
      ${pill(tone, label)}
      ${ciPill(t.ci)}
      <span class="queue-title">${esc(t.title)}</span>
      <span class="mono small muted">${esc(t.ref)}${t.pr ? ` · PR #${t.pr.number}` : ""}</span>
      ${t.pr?.url ? `<wa-button size="s" appearance="outlined" href="${esc(t.pr.url)}" target="_blank" rel="noreferrer">เปิด PR</wa-button>` : ""}
      ${t.cannotRun && canRun(t) ? cannotRunNote(t.cannotRun) : runButton(t, "filled")}
    </div>`;
}

/** Merged and waiting for the owner to try it on staging: ผ่าน / ขอแก้ is the UAT todo in รอคุณ. */
function stagingRow(t: QueueView["staging"][number]): string {
  return `
    <div class="queue-row is-slim" data-open-ticket="${esc(t.ref)}" tabindex="0">
      ${pill("brand", "ทดสอบบน staging")}
      <span class="queue-title">${esc(t.title)}</span>
      <span class="mono small muted">${esc(t.ref)}${t.pr ? ` · PR #${t.pr.number}` : ""}</span>
      ${
        /^https?:\/\//i.test(t.staging)
          ? `<wa-button size="s" appearance="outlined" href="${esc(t.staging)}" target="_blank" rel="noreferrer">เปิด staging</wa-button>`
          : ""
      }
      <span class="small waiting-text">รอคุณทดสอบ — ผ่าน / ขอแก้ ที่ todo ในรอคุณ</span>
    </div>`;
}

/** Why รัน is not offered now, in the board's words (`cannotRun` from `GET /api/queue`). */
function cannotRunNote(why: string): string {
  return `<span class="muted small queue-cannot-run" title="${esc(why)}">${esc(why)}</span>`;
}

function queuedRow(t: QueueView["queued"][number], i: number): string {
  // Whether รัน may start now (one run per ระบบ, a free machine) is the board's call: `cannotRun` says why not.
  const reason = t.blocked
    ? `${meaningPill("blocked", "ถูกบล็อก", { title: `Blocked by ${t.blockedBy.join(", ")}` })}`
    : `<wa-button size="s" appearance="plain" data-pick="${esc(t.ref)}" title="ย้ายเป็นกำลังทำ แล้วคัดลอกคำสั่งไปรันเอง">หยิบไปรันเอง</wa-button>${t.cannotRun ? cannotRunNote(t.cannotRun) : runButton(t, "filled")}`;
  const hint = t.blocked && t.waitingOn.length ? ` · รอ ${esc(t.waitingOn.join(", "))}` : "";
  return `
    <div class="queue-pos-row${t.blocked ? " is-faded" : ""}" data-open-ticket="${esc(t.ref)}" tabindex="0">
      <span class="pos">${i + 1}</span>
      <div class="queue-pos-main">
        <b>${esc(t.title)}</b>
        <div class="small muted"><span class="mono">${esc(t.ref)}</span> · ${esc(t.priority)}${hint}${t.run ? ` · ${t.run.state === "failed" ? "รันไม่สำเร็จ" : "เคยรันแล้ว"}` : ""}</div>
      </div>
      <div class="row">${reason}</div>
    </div>`;
}

function quotaRow(t: Ticket): string {
  return `
    <div class="queue-row is-slim" data-open-ticket="${esc(t.ref)}" tabindex="0">
      <span class="mono small"><b>${esc(t.ref)}</b></span>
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
    toast(errorText(err), "danger");
  }
}
