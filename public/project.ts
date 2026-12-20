import { HEALTHS, PHASES, type Project, type Ticket, type TicketStatus } from "../src/core/domain.ts";
import type { ActivityEntry, Agent, AgentStatus } from "../src/core/agent-domain.ts";
import { NOTE_KIND_LABELS, type Note } from "../src/core/note-domain.ts";
import { REQUEST_TYPE_LABELS } from "../src/core/request-domain.ts";
import { projectAgents } from "./agents.ts";
import { kindOf } from "./drawer.ts";
import { openTodos } from "./inbox.ts";
import { liftButton, projectNotes } from "./notes.ts";
import { draftApproveButton, projectPlans } from "./plans.ts";
import { ciPill, prPill, runStatus, stagingLink } from "./queue.ts";
import { renderRunTargets } from "./machines.ts";
import { NOTE_KIND_MEANING, avatar, meaningPill, optionValue, pill, stepBar, type Meaning } from "./kit.ts";
import { healthHue, meaningHue } from "./meaning.ts";
import { ago, esc, shortDate, THAI_MONTHS, ticketHref } from "./format.ts";

/**
 * หน้าระบบ (#/p/<code>, redesign ticket 07): the sun band with the ระบบ's
 * context, the Tickets · ไทม์ไลน์ · โน้ต · Agent tabs, and the side column
 * (Milestones, รอคุณในระบบนี้, Blocker, repo). Only draws HTML; app.ts keeps
 * the page's state and its handlers (`data-*` hooks below are what it listens to).
 * The Ticket opens in the drawer over this page, so the Kanban keeps its width.
 */

export type ProjectTab = "tickets" | "timeline" | "notes" | "agents";

export type ProjectPageData = {
  project: Project;
  tickets: Ticket[];
  activity: ActivityEntry[];
  tab: ProjectTab;
  /** The Ticket open in the drawer, if any: its card is marked. */
  openRef: string | null;
};

/** Kanban lanes; dropping a Ticket on a lane sets the lane's status. */
export const COLUMNS: { status: TicketStatus; label: string; shows: TicketStatus[] }[] = [
  { status: "queued", label: "ต้องทำ", shows: ["queued"] },
  { status: "in-progress", label: "กำลังทำ", shows: ["in-progress", "unclear"] },
  { status: "in-review", label: "รอรีวิว PR", shows: ["in-review"] },
  { status: "on-staging", label: "ทดสอบบน staging", shows: ["on-staging"] },
  { status: "done", label: "เสร็จ", shows: ["done"] },
];

/** Done Tickets shown before "+ อีก n ใบ". */
const DONE_SHOWN = 5;
/** The owner opened the whole done lane (kept across re-renders, reset per ระบบ). */
let doneOpenFor: string | null = null;

export function showAllDone(code: string) {
  doneOpenFor = code;
}

export function renderProjectView(d: ProjectPageData): string {
  const p = d.project;
  const agents = projectAgents(p.code, d.tickets);
  const notes = projectNotes(p.code);
  const tab = (name: ProjectTab, label: string, n: number) =>
    `<wa-tab slot="nav" panel="${name}">${label}<span class="ptab-count">${n}</span></wa-tab>`;
  return `
    <div class="project-page">
      <a class="back-link" href="#/overview">← ระบบทั้งหมด</a>
      ${renderBand(p)}
      <div class="project-layout">
        <div class="project-main">
          <wa-button size="s" appearance="outlined" class="ptab-add" data-ticket-add-focus><wa-icon slot="start" name="plus"></wa-icon>Ticket</wa-button>
          <wa-tab-group class="ptabs" active="${d.tab}" aria-label="ส่วนของหน้าระบบ" without-scroll-controls>
            ${tab("tickets", "Tickets", d.tickets.length)}
            ${tab("timeline", "ไทม์ไลน์", d.activity.length)}
            ${tab("notes", "โน้ต", notes.length)}
            ${tab("agents", "Agent", agents.length)}
            <wa-tab-panel name="tickets">${renderKanban(p, d.tickets, agents, d.openRef)}</wa-tab-panel>
            <wa-tab-panel name="timeline">${renderTimeline(d.activity)}</wa-tab-panel>
            <wa-tab-panel name="notes">${renderNotes(p.code, notes)}</wa-tab-panel>
            <wa-tab-panel name="agents">${renderAgents(d.tickets, agents)}</wa-tab-panel>
          </wa-tab-group>
        </div>
        <aside class="psidebar">${renderSidebar(p, d.tickets)}</aside>
      </div>
    </div>`;
}

/* ===== The sun band ===== */

function renderBand(p: Project): string {
  const t = p.tickets;
  const eyebrow = [p.code, p.category, `กำหนดส่ง ${shortDate(p.targetDate)}`].filter(Boolean).map(esc).join(" · ");
  const options = (values: readonly string[]) => values.map((v) => `<wa-option value="${optionValue(v)}">${esc(v)}</wa-option>`).join("");
  return `
    <header class="band">
      <div class="band-code">${eyebrow}<span class="band-updated${p.stale ? " is-stale" : ""}">${esc(p.stale ? `นิ่ง ${p.daysSinceUpdate} วัน` : "")}</span></div>
      <h1>${esc(p.name)}</h1>
      <wa-textarea class="band-focus sr-label" label="Next Focus (Agent อ่านค่านี้ตอนเริ่มงาน)" rows="1" resize="auto" data-next-focus
        placeholder="ต่อไป: ยังไม่ได้ตั้ง — พิมพ์ขั้นถัดไปที่นี่" value="${esc(p.nextFocus)}"></wa-textarea>
      ${p.blocker ? `<div class="band-blocker"><b>Blocker:</b> ${esc(p.blocker)}</div>` : ""}
      <div class="band-row">
        <wa-select size="s" pill class="band-select sr-label" label="เฟส" data-project-field="phase" value="${optionValue(p.phase)}">${options(PHASES)}</wa-select>
        <wa-select size="s" pill class="band-select sr-label hue-${healthHue(p.health)}" label="สุขภาพงาน" data-project-field="health" value="${optionValue(p.health)}"><span slot="start" class="band-dot" aria-hidden="true"></span>${options(HEALTHS)}</wa-select>
        ${p.stack.map((s) => `<span class="band-pill">${esc(s)}</span>`).join("")}
        <div class="band-track" role="progressbar" aria-label="ความคืบหน้า" aria-valuenow="${t.progress}" aria-valuemin="0" aria-valuemax="100"><i style="width:${t.progress}%"></i></div>
        <b class="band-pct">${t.progress}%</b>
        <span class="band-count">${t.done}/${t.total} Ticket${t.draft ? ` · draft ${t.draft}` : ""}</span>
      </div>
    </header>`;
}

/* ===== Tickets: the Kanban ===== */

function renderKanban(p: Project, tickets: Ticket[], agents: Agent[], openRef: string | null): string {
  const code = p.code;
  const drafts = tickets.filter((t) => t.status === "draft");
  const card = (t: Ticket) => renderCard(t, agents, openRef, p.links.staging);
  return `
    <div class="kanban">
      ${COLUMNS.map((col) => {
        const list = col.shows.flatMap((s) => tickets.filter((t) => t.status === s));
        const done = col.status === "done";
        const shown = done && doneOpenFor !== code ? list.slice(0, DONE_SHOWN) : list;
        const more = list.length - shown.length;
        return `
          <section class="lane" data-drop-status="${col.status}" aria-label="${col.label}">
            <h3>${col.label} <span class="lane-count">${list.length + (col.status === "queued" ? drafts.length : 0)}</span></h3>
            <div class="lane-list" data-ticket-list>
              ${shown.map(card).join("")}
              ${col.status === "queued" ? drafts.map((t) => `<div class="draft-item">${card(t)}${draftApproveButton(t)}</div>`).join("") : ""}
              ${more > 0 ? `<wa-button size="s" appearance="plain" class="lane-more" data-show-done>+ อีก ${more} ใบ</wa-button>` : ""}
            </div>
            ${
              col.status === "queued"
                ? `<form class="inline-add inline-add-ticket" data-add-ticket>
                     <wa-input name="title" size="s" class="sr-label dashed" label="เพิ่ม Ticket" placeholder="＋ เพิ่ม Ticket แล้วกด Enter" autocomplete="off"></wa-input>
                     <wa-select name="status" size="s" class="sr-label" label="เพิ่มเข้า" value="queued" title="Ready = เข้าคิวให้ Agent หยิบ · Backlog = เก็บไว้ก่อน (draft)">
                       <wa-option value="queued">Ready</wa-option>
                       <wa-option value="draft">Backlog</wa-option>
                     </wa-select>
                   </form>`
                : ""
            }
          </section>`;
      }).join("")}
    </div>`;
}

function renderCard(t: Ticket, agents: Agent[], openRef: string | null, staging: string): string {
  const waiting = t.blocked && t.status !== "done";
  const cls = [
    "ticket-card",
    t.status === "done" ? "is-done-card" : "",
    t.status === "draft" ? "is-draft" : "",
    waiting ? "is-blocked" : "",
    t.ref === openRef ? "is-active" : "",
  ].filter(Boolean).join(" ");
  const agent = t.by ? agents.find((a) => a.name === t.by) : undefined;
  const acDone = t.ac.filter((a) => a.done).length;
  const pills = [
    t.status === "draft" ? meaningPill("draft", "draft") : "",
    t.status === "unclear" ? meaningPill("waiting", "รอคุณตัดสิน") : "",
    t.quotaStop ? pill("danger", "หยุดเพราะโควตา", { icon: "gauge" }) : "",
    t.priority === "P1" && t.status !== "done" ? pill("danger", "P1") : "",
    prPill(t.pr),
    t.status === "on-staging" ? stagingLink(staging) : "",
    t.status === "done" ? "" : ciPill(t.ci),
  ].filter(Boolean).join("");
  return `
    <article class="${cls}" draggable="true" data-ref="${esc(t.ref)}" tabindex="0" role="button" aria-label="${esc(`${t.ref} ${t.title}`)}"${t.ref === openRef ? ' aria-current="true"' : ""}>
      <span class="tk-ref">${esc(t.ref)}${t.ac.length ? ` · AC ${acDone}/${t.ac.length}` : ""}</span>
      <span class="tk-title">${esc(t.title)}</span>
      ${pills ? `<span class="tk-pills">${pills}</span>` : ""}
      ${waiting ? `<span class="tk-wait"><wa-icon name="link"></wa-icon> รอ ${esc(t.blockedBy.join(", "))}</span>` : ""}
      ${t.status === "in-progress" ? stepBar(t, { compact: true }) : ""}
      ${t.by && t.status !== "done" ? `<span class="tk-by">${avatar(agent?.kind ?? kindOf(t.by), { size: "s", name: t.by })}${esc(t.by)}</span>` : ""}
      ${t.run && (t.status === "in-progress" || t.status === "queued") ? runStatus({ ...t, run: { ...t.run, note: "" } }) : ""}
    </article>`;
}

/* ===== ไทม์ไลน์ ===== */

/** "10:42" today, "เมื่อวาน", or "3 ธ.ค." — the time column of a timeline line. */
export function timeLabel(iso: string, now = new Date()): string {
  const at = new Date(iso);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days <= 0) return at.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
  if (days === 1) return "เมื่อวาน";
  return `${at.getDate()} ${THAI_MONTHS[at.getMonth()]}${at.getFullYear() !== now.getFullYear() ? ` ${at.getFullYear()}` : ""}`;
}

function renderTimeline(activity: ActivityEntry[]): string {
  const lines = activity.map((e) => {
    const who = e.actor === "agent" && e.agent ? e.agent.name : e.actor === "git" ? "" : "คุณ";
    const face = e.actor === "agent" && e.agent ? avatar(e.agent.kind, { size: "s", name: e.agent.name }) : avatar(e.actor === "git" ? "git" : "me", { size: "s" });
    // First line is what happened; anything after it reads as the note under it.
    const [head = "", ...rest] = e.text.split("\n");
    const sub = rest.join("\n").trim();
    // Only the owner's own lines can be kept as a note (not an Agent's, git's, or a wake log).
    const lift = e.actor === "me" && !e.agent ? liftButton("activity", e.id) : "";
    return `
      <div class="act">
        ${face}
        <div class="act-body">
          <div>${who ? `<b>${esc(who)}</b> ` : ""}${esc(head)}</div>
          ${sub ? `<div class="act-sub">${esc(sub)}</div>` : ""}
        </div>
        <span class="act-end">${lift}<time datetime="${esc(e.at)}" title="${esc(new Date(e.at).toLocaleString("th-TH"))}">${timeLabel(e.at)}</time></span>
      </div>`;
  });
  return `
    <div class="ptimeline">
      <form class="checkin" data-add-note>
        <wa-input name="text" size="s" class="sr-label" label="บันทึก Check-in" placeholder="บันทึก Check-in / อัปเดตความคืบหน้า แล้วกด Enter" autocomplete="off"></wa-input>
      </form>
      ${lines.join("") || '<div class="empty-sm muted">ยังไม่มีความเคลื่อนไหว</div>'}
    </div>`;
}

/* ===== โน้ต ===== */


/** A line of plain text from a note's markdown. */
function plainText(body: string): string {
  const text = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:[#>]+|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*`~|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > 220 ? `${text.slice(0, 220)}…` : text;
}

function renderNotes(code: string, notes: Note[]): string {
  const sorted = [...notes.filter((n) => n.pinned), ...notes.filter((n) => !n.pinned)];
  const card = (n: Note) => {
    const k = NOTE_KIND_LABELS[n.kind];
    return `
      <article class="pnote hue-${meaningHue(NOTE_KIND_MEANING[n.kind])}" data-note-open="${n.id}" tabindex="0" role="button" aria-label="${esc(`${k.label}: ${n.title}`)}">
        <div class="pnote-by">
          ${n.pinned ? '<wa-icon name="thumbtack" label="ปักหมุด"></wa-icon>' : ""}
          ${n.unreviewed ? meaningPill("waiting", "ยังไม่ตรวจ") : ""}
          <span>${esc(k.label)} · ${n.agent ? esc(n.agent.name) : "คุณ"}${n.ticket ? ` · <span class="mono">${esc(n.ticket)}</span>` : ""}</span>
          ${n.visibility === "owner-only" ? '<span title="Agent มองไม่เห็นโน้ตนี้"><wa-icon name="lock"></wa-icon> เฉพาะคุณ</span>' : ""}
        </div>
        <h3>${esc(n.title)}</h3>
        ${n.body ? `<p>${esc(plainText(n.body))}</p>` : ""}
        ${n.unreviewed ? `<wa-button size="xs" appearance="outlined" class="pnote-review" data-note-review="${n.id}"><wa-icon slot="start" name="check"></wa-icon>ตรวจแล้ว</wa-button>` : ""}
      </article>`;
  };
  return `
    <div class="pnotes">
      <div class="pnotes-bar">
        <p class="hint">ความรู้ของระบบนี้ โน้ตที่ปักหมุดอยู่บนสุด · Agent เห็นทุกโน้ต ยกเว้นที่ตั้งเป็น <wa-icon name="lock"></wa-icon> เฉพาะคุณ</p>
        <a class="link small" href="#/notes?project=${encodeURIComponent(code)}">ดูในคลังโน้ต ›</a>
        <wa-button size="s" appearance="outlined" data-note-new><wa-icon slot="start" name="plus"></wa-icon>จดโน้ต</wa-button>
      </div>
      ${sorted.length ? `<div class="pmasonry">${sorted.map(card).join("")}</div>` : `<div class="panel empty-sm muted">ยังไม่มีโน้ตของระบบนี้ — กด N เพื่อจด</div>`}
    </div>`;
}

/* ===== Agent ===== */

const AGENT_STATE: Record<AgentStatus, { label: string; meaning: Meaning }> = {
  working: { label: "ทำงาน", meaning: "working" },
  waiting: { label: "รอคุณ", meaning: "waiting" },
  idle: { label: "ว่าง", meaning: "idle" },
  offline: { label: "ออฟไลน์", meaning: "idle" },
};

function renderAgents(tickets: Ticket[], agents: Agent[]): string {
  if (!agents.length) {
    return `<div class="panel empty-sm muted">ยังไม่มี Agent ทำงานกับระบบนี้ · <a href="#/agents/connect">เชื่อมต่อ Agent</a></div>`;
  }
  return `<div class="pagents">${agents
    .map((a) => {
      const s = AGENT_STATE[a.status];
      const holding = tickets.filter((t) => t.by === a.name && (t.status === "in-progress" || t.status === "in-review"));
      const doneHere = tickets.filter((t) => t.by === a.name && t.status === "done").length;
      const now = holding.find((t) => t.status === "in-progress");
      return `
        <article class="panel pagent">
          <div class="row">${avatar(a.kind, { name: a.name })}<b>${esc(a.name)}</b><span class="sp"></span>${meaningPill(s.meaning, s.label, { dot: true })}</div>
          ${a.task ? `<div>${esc(a.task)}</div>` : ""}
          ${now ? stepBar(now, { compact: true }) : ""}
          ${holding.length ? `<div class="small">ถือ ${holding.map((t) => `<span class="mono">${esc(t.ref)}</span>`).join(", ")}</div>` : ""}
          <div class="hint">heartbeat ${a.lastHeartbeatAt ? ago(a.lastHeartbeatAt) : "ยังไม่เคยส่ง"} · ทำเสร็จ ${doneHere} Ticket ในระบบนี้</div>
        </article>`;
    })
    .join("")}</div>`;
}

/* ===== Side column ===== */

function renderSidebar(p: Project, tickets: Ticket[]): string {
  const phaseIdx = PHASES.indexOf(p.phase);
  const plans = projectPlans(p.code);
  // Blocking first (an Agent is stopped on it), each part oldest first.
  const open = openTodos(p.code);
  const todos = [...open.filter((r) => r.blocking), ...open.filter((r) => !r.blocking)];
  // Raw <button>/<a> rows, not wa-button: a pill plus a title that truncates, a row layout the kit has no component for.
  const waiting = [
    ...plans.map(
      (plan) =>
        `<button type="button" class="wait-row" data-open-plan="${plan.id}">${meaningPill("plan", "แผน")}<span>ตรวจแผน "${esc(plan.title)}"</span></button>`,
    ),
    ...todos.map(
      (r) =>
        `<a class="wait-row" href="#/inbox">${meaningPill(r.blocking ? "waiting" : "idle", REQUEST_TYPE_LABELS[r.type].label)}<span>${esc(r.title)}</span></a>`,
    ),
  ];
  return `
    <section class="panel side-card">
      <h4>Milestones</h4>
      <ol class="ms">
        ${PHASES.map((ph, i) => {
          const state = i < phaseIdx ? "is-past" : i === phaseIdx ? "is-current" : "";
          // A raw <button>: a stepper row (dot + เฟส); the kit has no stepper and wa-button is a pill.
          return `<li><button type="button" class="ms-step ${state}" data-set-phase="${esc(ph)}" ${i === phaseIdx ? 'aria-current="step"' : ""} title="ตั้งเฟสเป็น ${esc(ph)}"><i aria-hidden="true"></i>${esc(ph)}</button></li>`;
        }).join("")}
      </ol>
    </section>
    <section class="panel side-card">
      <h4>รอคุณในระบบนี้${waiting.length ? ` <span class="lane-count">${waiting.length}</span>` : ""}</h4>
      ${waiting.length ? `<div class="wait-list">${waiting.join("")}</div>${todos.length ? `<a class="link small" href="#/inbox">ไปที่กองรอคุณ ›</a>` : ""}` : '<p class="hint">ไม่มีอะไรรอคุณในระบบนี้</p>'}
    </section>
    <section class="panel side-card${p.blocker ? " has-blocker" : ""}">
      <h4>Blocker</h4>
      ${
        p.blocker
          ? `<p class="side-blocker">${esc(p.blocker)}</p>
             <div class="row"><wa-button size="s" appearance="outlined" data-clear-blocker><wa-icon slot="start" name="check"></wa-icon>แก้แล้ว</wa-button><wa-button size="s" appearance="plain" data-set-blocker>แก้ข้อความ</wa-button></div>`
          : '<p class="hint">ยังไม่มี · <a class="link" href="#" data-set-blocker>เพิ่ม</a></p>'
      }
    </section>
    ${renderGitBox(p, tickets)}
    <section class="panel side-card">
      <h4>Repo</h4>
      ${p.links.repo ? `<code class="small side-repo">${esc(p.links.repo)}</code>` : ""}
      <wa-input class="sr-label" label="path ของ repo ในเครื่อง server" size="s" data-repo-path value="${esc(p.repoPath)}"
        placeholder="~/Sites/${esc(p.code.toLowerCase())}" autocomplete="off" spellcheck="false"></wa-input>
      <p class="hint">path ในเครื่อง server · เครื่องอื่นตั้งด้วย <code>devboard runner repo add ${esc(p.code)} &lt;path&gt;</code></p>
      <div class="small"><span class="muted" title="เครื่องที่ปุ่ม “รัน” ส่งงานของระบบนี้ไปได้">รันได้ที่</span> ${renderRunTargets(p)}</div>
    </section>`;
}

/** The Git box: each Ticket in flight (กำลังทำ, รอรีวิว PR) with its branch and PR, and how many PRs merged. */
function renderGitBox(p: Project, tickets: Ticket[]): string {
  const inFlight = tickets.filter((t) => t.status === "in-progress" || t.status === "in-review");
  const merged = tickets.filter((t) => t.pr?.state === "MERGED").length;
  const rows = inFlight.map(
    (t) => `
      <li class="git-row">
        <div class="git-row-head">
          <a class="mono link-plain" href="${ticketHref(p.code, t.ref)}" title="${esc(t.title)}"><b>${esc(t.ref)}</b></a>
          ${t.pr ? prPill(t.pr) : pill("neutral", "ยังไม่มี PR")}
        </div>
        ${t.branch ? `<code class="git-branch" ${t.worktree ? `title="${esc(t.worktree)}"` : ""}>${esc(t.branch)}</code>` : '<span class="hint">ยังไม่รายงาน branch</span>'}
      </li>`,
  );
  return `
    <section class="panel side-card" data-git-box>
      <h4>Git${rows.length ? ` <span class="lane-count">${rows.length}</span>` : ""}</h4>
      ${rows.length ? `<ul class="git-list">${rows.join("")}</ul>` : '<p class="hint">ไม่มี Ticket ที่กำลังทำหรือรอรีวิว PR</p>'}
      ${merged ? `<p class="hint">merge แล้ว ${merged} PR</p>` : ""}
    </section>`;
}
