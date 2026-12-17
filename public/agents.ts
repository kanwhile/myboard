import {
  AGENT_KINDS,
  type ActivityEntry,
  type Agent,
  type AgentKind,
  type AgentRole,
  type AgentScope,
  type AgentStatus,
} from "../src/core/agent-domain.ts";
import type { Project, QueueView, Ticket } from "../src/core/domain.ts";
import type { PublishedChange } from "../src/core/changes.ts";
import { agentInstructions } from "../src/core/agent-instructions.ts";
import { taskQueueConfig } from "../src/core/task-queue-config.ts";
import { ask, avatar as kitAvatar, hl, meaningPill, pageHead, stepBar, type Meaning } from "./kit.ts";
import { ago, api, esc, snippet, ticketHref } from "./format.ts";
import { machineCounts, renderMachines } from "./machines.ts";

/**
 * The Agents menu (ticket 10): sub-tabs Agents · ความเคลื่อนไหว · เครื่อง ·
 * เชื่อมต่อ Agent under one sentence heading. Talks only to the REST adapter,
 * like the rest of the page.
 */

export type AgentsContext = {
  /** Re-render the current view. */
  render(): void;
  /** Re-render for a pushed change; waits while the owner is typing or dragging. */
  liveRender(): void;
  toast(message: string): void;
  projects(): Project[];
  /** The visible view's id; "project" on a ระบบ page. */
  currentViewId(): string;
};

type Tool = { name: string; group: string; description: string; readOnly: boolean };

/** Labels per kind; the avatar colours live in kit.ts `avatar`. */
const KINDS: Record<AgentKind, { label: string }> = {
  "claude-code": { label: "Claude Code" },
  opencode: { label: "OpenCode" },
  codex: { label: "Codex" },
  openbot: { label: "OpenBot" },
  cursor: { label: "Cursor" },
  custom: { label: "REST / อื่น ๆ" },
};

const ROLES: Record<AgentRole, string> = { planner: "วางแผน", implementer: "ลงมือทำ" };

const SCOPES: Record<AgentScope, string> = {
  "read-write": "อ่าน + เขียน (แนะนำ)",
  read: "อ่านอย่างเดียว",
  "write-confirm": "เขียนได้ แต่เปลี่ยนเฟส / ปิดงานต้องให้ฉันยืนยัน",
};

/** Status colours follow DESIGN.md: ทำงาน = mint, รอคุณ = coral, ว่าง / ออฟไลน์ = quiet. */
const STATUSES: Record<AgentStatus, { label: string; meaning: Meaning }> = {
  working: { label: "ทำงาน", meaning: "working" },
  waiting: { label: "รอคุณ", meaning: "waiting" },
  idle: { label: "ว่าง", meaning: "idle" },
  offline: { label: "ออฟไลน์", meaning: "idle" },
};

const statusPill = (s: AgentStatus) => meaningPill(STATUSES[s].meaning, STATUSES[s].label, { dot: s !== "offline" });

/** `<wa-option value="">` cannot be chosen, so "all" gets a value of its own. */
const ALL = "__all";

/** "Who" filter of the Activity feed: everyone, the owner, Git, every Agent, or one Agent (`agent:<id>`). */
const WHO = [
  [ALL, "ทุกคน"],
  ["me", "ฉัน"],
  ["git", "Git"],
  ["agent", "Agent ทุกตัว"],
] as const;

const state = {
  agents: [] as Agent[],
  tools: [] as Tool[],
  /** The Activity feed, filtered by `who` and `project`. */
  activity: [] as ActivityEntry[],
  /** Recent Activity of everyone: an Agent card's last update. */
  recent: [] as ActivityEntry[],
  /** In-progress Tickets: an Agent card's current task and step bar. */
  working: [] as Ticket[],
  who: "" as string,
  project: "" as string,
  error: "",
};

let ctx: AgentsContext;

export const agentViews = [
  { id: "activity", label: "ความเคลื่อนไหว", render: () => page("activity", renderActivity) },
  { id: "agents", label: "Agents", render: () => page("agents", renderAgents) },
  { id: "agents/machines", label: "เครื่อง", render: () => page("agents/machines", renderMachinesView) },
  { id: "agents/connect", label: "เชื่อมต่อ Agent", render: () => page("agents/connect", renderConnectView) },
];

/** The Agents menu's views (`agents`, `agents/machines`, `agents/connect`) and the Activity feed. */
const isAgentsView = (view: string) => view === "agents" || view.startsWith("agents/") || view === "activity";

/* ===== Data ===== */

async function loadAgents() {
  const [{ agents }, { tools }] = await Promise.all([
    api<{ agents: Agent[] }>("/api/agents"),
    state.tools.length ? Promise.resolve({ tools: state.tools }) : api<{ tools: Tool[] }>("/api/mcp/tools"),
  ]);
  state.agents = agents;
  state.tools = tools;
}

function activityQuery(): string {
  const q = new URLSearchParams();
  if (state.who.startsWith("agent:")) q.set("agent", state.who.slice("agent:".length));
  else if (state.who) q.set("actor", state.who);
  if (state.project) q.set("project", state.project);
  return q.toString();
}

async function loadActivity() {
  state.activity = (await api<{ activity: ActivityEntry[] }>(`/api/activity?${activityQuery()}`)).activity;
}

/** What the Agent cards add to the Agents: their in-progress Tickets and their last update. */
async function loadCardExtras() {
  const [queue, { activity }] = await Promise.all([
    api<QueueView>("/api/queue"),
    api<{ activity: ActivityEntry[] }>("/api/activity?actor=agent&limit=200"),
  ]);
  const seen = new Set<string>();
  state.working = [...queue.running, ...queue.quotaStopped].filter((t) => !seen.has(t.ref) && seen.add(t.ref));
  state.recent = activity;
}

/** Refresh what the visible view needs, then re-render (`live`: through the render guard). */
async function refresh(live: boolean | Event = false) {
  const view = ctx.currentViewId();
  if (view !== "agents/connect") forgetToken();
  if (!isAgentsView(view) && view !== "project" && view !== "today") return;
  try {
    await loadAgents();
    if (view === "activity") await loadActivity();
    if (view === "agents" || view === "today") await loadCardExtras();
    state.error = "";
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err);
  }
  if (live === true) ctx.liveRender();
  else ctx.render();
}

export function initAgents(context: AgentsContext) {
  ctx = context;
  document.addEventListener("click", onClick);
  document.addEventListener("change", onChange);
  document.addEventListener("input", onInput);
  window.addEventListener("hashchange", refresh);
  // Changes arrive live (onAgentChange). Only the passage of time is not pushed:
  // an Agent turns ออฟไลน์ after 15 min without a heartbeat, and "n นาทีที่แล้ว" ages.
  setInterval(() => {
    if (!document.hidden) refresh(true);
  }, 60_000);
  refresh();
}

/** Ticket moves and step reports change the Agent cards; refetch once. */
let cardRefetch: ReturnType<typeof setTimeout> | undefined;

/** Apply a pushed change to what this page shows. */
export function onAgentChange(change: PublishedChange) {
  const view = ctx.currentViewId();
  if (change.type.startsWith("ticket.")) {
    if (view !== "agents" && view !== "today") return;
    clearTimeout(cardRefetch);
    cardRefetch = setTimeout(() => refresh(true), 50);
    return;
  }
  if (change.type === "agent.changed") {
    const agent = change.data as Agent;
    const i = state.agents.findIndex((a) => a.id === agent.id);
    if (i === -1) state.agents.push(agent);
    else state.agents[i] = agent;
    // A heartbeat newer than the one before the token was issued = the new token works.
    const fresh = agent.lastHeartbeatAt && agent.lastHeartbeatAt !== connect.beatBefore;
    if (connect.agent?.id === agent.id && fresh && !connect.agent.lastHeartbeatAt) {
      connect.agent = agent;
      if (view === "agents/connect" && connect.step === 3) ctx.toast(`${agent.name} เชื่อมต่อแล้ว`);
    }
  } else if (change.type === "agent.removed") {
    const { id } = change.data as { id: string };
    state.agents = state.agents.filter((a) => a.id !== id);
  } else if (change.type === "activity.added") {
    const entry = change.data as ActivityEntry;
    if (entry.actor === "agent" && !state.recent.some((e) => e.id === entry.id)) state.recent = [entry, ...state.recent].slice(0, 200);
    if (shownInFeed(entry) && !state.activity.some((e) => e.id === entry.id)) {
      state.activity = [entry, ...state.activity].slice(0, 200);
    }
  } else return;
  if (isAgentsView(view) || view === "today" || (view === "project" && change.type !== "activity.added")) ctx.liveRender();
}

/* ===== What the วันนี้ page (today.ts) reads ===== */

/** Every Agent (loaded on the Agents views, a ระบบ page and วันนี้). */
export const agentList = (): Agent[] => state.agents;
/** In-progress Tickets (and those stopped for quota), oldest first. */
export const workingTickets = (): Ticket[] => state.working;
/** The in-progress Tickets an Agent holds. */
export const agentTickets = (a: Agent): Ticket[] => state.working.filter((t) => t.by === a.name);
/** Agent status labels and colours, shared with the วันนี้ page. */
export { statusPill as agentStatusPill };

function shownInFeed(entry: ActivityEntry): boolean {
  const who = state.who.startsWith("agent:")
    ? entry.agent?.id === state.who.slice("agent:".length)
    : !state.who || entry.actor === state.who;
  return who && (!state.project || entry.project === state.project);
}

/** After a reconnect: changes may have been missed, refetch. */
export function resyncAgents() {
  refresh(true);
}

/* ===== The Agents menu: one heading, then the sub-tab ===== */

function page(view: string, body: () => string): string {
  // The page may render once before initAgents.
  if (!ctx) return "";
  return `<div class="page agents-page">${head(view)}${state.error ? errorPanel() : body()}</div>`;
}

function head(view: string): string {
  const connected = state.agents.filter((a) => a.status !== "offline").length;
  const working = state.agents.filter((a) => a.status === "working").length;
  const eyebrow = `Agents · ${connected} เชื่อมต่อ · ${working} ทำงาน`;
  if (view === "activity") return pageHead({ eyebrow, size: "m", ...activityTitle() });
  if (view === "agents/machines") return pageHead({ eyebrow, size: "m", ...machinesTitle() });
  if (view === "agents/connect") {
    return pageHead({
      eyebrow,
      size: "m",
      title: "เชื่อมต่อ Agent ใน 3 ขั้น",
      lede: "Agent เชื่อมกับบอร์ดผ่าน MCP (Streamable HTTP) ด้วย token ของตัวเอง ทำ 3 ขั้นนี้ครั้งแรกครั้งเดียว",
    });
  }
  return pageHead({ eyebrow, size: "m", ...agentsTitle() });
}

function agentsTitle(): { title: string; lede?: string } {
  if (!state.agents.length) {
    return { title: "ยังไม่มี Agent เชื่อมต่อ", lede: "เชื่อมต่อ Agent ตัวแรกด้วย token ของมันเอง แล้วงานของมันจะขึ้นที่นี่" };
  }
  const working = state.agents.filter((a) => a.status === "working").length;
  const waiting = state.agents.filter((a) => a.status === "waiting");
  const parts = [
    working ? `${hl("mint", `${working} Agent`)} กำลังทำงาน` : "",
    waiting.length ? `${hl("coral", `${waiting.length} ตัว`)} รอคุณ` : "",
  ].filter(Boolean);
  const title = parts.length ? parts.join(" และ ") : "ทุก Agent ว่างอยู่";
  const lede = waiting.length
    ? `ตอบเรื่องที่ ${waiting.map((a) => a.name).join(", ")} รออยู่ในหน้ารอคุณ แล้วงานเดินต่อได้`
    : working
      ? undefined
      : "ไม่มี Ticket ไหนกำลังทำ — หยิบงานจากคิวให้ Agent ได้";
  return { title, lede };
}

function activityTitle(): { title: string; lede?: string } {
  const today = state.activity.filter((e) => dayKey(e.at) === dayKey(new Date().toISOString())).length;
  return {
    title: today ? `วันนี้มี ${hl("mint", `${today} ความเคลื่อนไหว`)}` : "วันนี้ยังไม่มีความเคลื่อนไหว",
    lede: "ใครทำอะไรกับระบบไหน เรียงจากล่าสุด กรองตามระบบหรือผู้ทำได้",
  };
}

function machinesTitle(): { title: string; lede?: string } {
  const { total, connected } = machineCounts();
  const lede = "เครื่องอื่นที่รัน devboard runner ต่อเข้ามาที่บอร์ดนี้เพื่อรับการรัน · เครื่อง server (เครื่องที่รันบอร์ดนี้) รันได้เองโดยไม่ต้องเพิ่ม";
  if (!total) return { title: "ยังไม่มีเครื่องอื่น", lede };
  if (!connected) return { title: `ยังไม่มีเครื่องต่ออยู่ จาก ${total} เครื่อง`, lede };
  return { title: `${hl("mint", `${connected} เครื่อง`)} ต่ออยู่ จาก ${total} เครื่อง`, lede };
}

/* ===== Agents ===== */

function renderAgents(): string {
  return `
    <div class="agent-grid">
      ${state.agents.map(renderAgentCard).join("")}
      <a class="connect-tile" href="#/agents/connect">
        <wa-icon name="plug"></wa-icon>
        <b>เชื่อมต่อ Agent ใหม่</b>
        <span class="hint">สร้าง Token · วางค่า · ทดสอบ heartbeat</span>
      </a>
    </div>
    ${renderTools()}`;
}

/** The scope of an Agent: the ระบบ it is bound to, or every ระบบ. */
function scopeLabel(a: Agent): string {
  if (!a.project) return "ทุกระบบ";
  const project = ctx.projects().find((p) => p.code === a.project);
  return project ? `${a.project} ${project.name}` : a.project;
}

function renderAgentCard(a: Agent): string {
  const last = state.recent.find((e) => e.agent?.id === a.id);
  return `
    <article class="agent-card is-${a.status}">
      <div class="agent-head">
        ${kitAvatar(a.kind, { size: "l", name: a.name })}
        <div class="agent-name">
          <h3>${esc(a.name)}</h3>
          <div class="hint">${esc(ROLES[a.role])} · ${esc(scopeLabel(a))}</div>
        </div>
        ${statusPill(a.status)}
      </div>
      ${renderNow(a)}
      <div class="hint">${
        last
          ? `อัปเดตล่าสุด: “${esc(last.text)}” · ${ago(last.at)}`
          : a.events
            ? `ส่งอัปเดตมา ${a.events} ครั้ง`
            : "ยังไม่ได้ส่งอัปเดต"
      }</div>
      <dl class="agent-facts">
        <dt>ชนิด</dt><dd>${esc(KINDS[a.kind].label)}${a.host ? ` · เครื่อง ${esc(a.host)}` : ""}</dd>
        <dt>Heartbeat</dt><dd>${a.lastHeartbeatAt ? ago(a.lastHeartbeatAt) : "ยังไม่เคยส่ง"}</dd>
        <dt>สิทธิ์</dt><dd>${esc(SCOPES[a.scope])}</dd>
        <dt>ช่องทางปลุก</dt><dd>${
          a.dispatch
            ? `<code class="mono">${esc(a.dispatch.join(" "))}</code>`
            : '<span class="muted">ไม่มี (Agent เช็กเองด้วย get_request)</span>'
        }</dd>
      </dl>
      <div class="agent-actions">
        <wa-button size="s" appearance="outlined" data-agent-history="${esc(a.id)}">ดูความเคลื่อนไหว</wa-button>
        <wa-button size="s" appearance="outlined" data-agent-dispatch="${esc(a.id)}">${a.dispatch ? "แก้ช่องทางปลุก" : "ตั้งช่องทางปลุก"}</wa-button>
        ${a.dispatch ? `<wa-button size="s" appearance="outlined" data-agent-dispatch-off="${esc(a.id)}">ปิดการปลุก</wa-button>` : ""}
      </div>
      <div class="agent-token row">
        <span class="hint">Token</span>
        <wa-button size="s" appearance="plain" data-agent-rotate="${esc(a.id)}"><wa-icon slot="start" name="rotate-right"></wa-icon>Rotate</wa-button>
        <wa-button size="s" appearance="plain" variant="danger" data-agent-revoke="${esc(a.id)}"><wa-icon slot="start" name="circle-xmark"></wa-icon>Revoke</wa-button>
      </div>
    </article>`;
}

/**
 * งานปัจจุบัน: the in-progress Ticket the Agent holds, with its pick-task step
 * bar (opens the Ticket); else the task its heartbeat named.
 */
function renderNow(a: Agent): string {
  const tickets = state.working.filter((t) => t.by === a.name);
  const ticket = tickets[0];
  const more = tickets.length > 1 ? `<span class="hint">และอีก ${tickets.length - 1} Ticket</span>` : "";
  const inbox = a.status === "waiting" ? '<a class="link" href="#/inbox">ไปที่รอคุณ <wa-icon name="arrow-right"></wa-icon></a>' : "";
  const body = ticket
    ? `<a class="agent-task" href="${ticketHref(ticket.project, ticket.ref)}" data-open-ticket="${esc(ticket.ref)}" title="เปิด ${esc(ticket.ref)}">
        <span class="mono hint">${esc(ticket.ref)}</span>
        <b>${esc(ticket.title)}</b>
      </a>
      ${stepBar({ step: ticket.step, quotaStop: ticket.quotaStop, ref: ticket.ref }, { compact: true })}
      ${more}`
    : a.task
      ? `<b>${esc(a.task)}</b>`
      : '<span class="muted">ไม่มีงานที่ทำอยู่</span>';
  return `<div class="agent-now"><span class="hint">งานปัจจุบัน</span>${body}${inbox}</div>`;
}

function renderTools(): string {
  const groups = [...new Set(state.tools.map((t) => t.group))];
  return `
    <section class="agents-section">
      <div class="sec-head">
        <h2>MCP Tools ที่ Agent ใช้ได้</h2>
        <span class="hint">Endpoint <code class="mono">${esc(mcpUrl())}</code> · Streamable HTTP · ส่ง <code class="mono">Authorization: Bearer &lt;token&gt;</code></span>
      </div>
      ${groups
        .map(
          (g) => `
        <div class="tool-group">
          <span class="hint">${esc(g)}</span>
          <div class="tools-list">${state.tools
            .filter((t) => t.group === g)
            .map((t) => `<span class="tool-chip${t.readOnly ? " is-read" : ""}" title="${esc(`${t.description} · ${t.readOnly ? "อ่าน" : "เขียน"}`)}">${esc(t.name)}</span>`)
            .join("")}</div>
        </div>`,
        )
        .join("")}
    </section>`;
}

/** Sub-tab เครื่อง: the machines registered to take runs (ADR-0007). */
function renderMachinesView(): string {
  return renderMachines();
}

/* ===== ระบบ page: Agent tab (spec story 37) ===== */

/**
 * Agents working on one ระบบ: those whose heartbeat names it, and those that
 * hold one of its Tickets in progress or in review. Shows role and heartbeat.
 */
export function projectAgents(code: string, tickets: Ticket[]): Agent[] {
  const holders = new Set(tickets.filter((t) => t.status === "in-progress" || t.status === "in-review").map((t) => t.by));
  return state.agents.filter((a) => a.project === code || holders.has(a.name));
}

/** How many Agents report working on a ระบบ right now (the ระบบ card's foot). */
export function workingAgents(code: string): number {
  return state.agents.filter((a) => a.project === code && a.status === "working").length;
}

export function renderProjectAgents(code: string, tickets: Ticket[]): string {
  const agents = projectAgents(code, tickets);
  if (!agents.length) {
    return `<div class="panel empty-sm muted">ยังไม่มี Agent ทำงานกับระบบนี้ · <a href="#/agents/connect">เชื่อมต่อ Agent</a></div>`;
  }
  return `<div class="panel feed">${agents
    .map((a) => {
      const cards = tickets.filter((t) => t.by === a.name && (t.status === "in-progress" || t.status === "in-review"));
      return `
      <div class="feed-item project-agent">
        ${avatar(a.kind, a.name)}
        <div class="feed-body">
          <div><b>${esc(a.name)}</b> ${roleTag(ROLES[a.role])} ${statusPill(a.status)}</div>
          <div class="muted small">${esc(KINDS[a.kind].label)}${a.host ? " · เครื่อง " + esc(a.host) : ""} · Heartbeat ${a.lastHeartbeatAt ? ago(a.lastHeartbeatAt) : "ยังไม่เคยส่ง"}</div>
          ${a.task ? `<div class="small">${esc(a.task)}</div>` : ""}
          ${cards.length ? `<div class="muted small">ถือ ${cards.map((t) => `<span class="mono">${esc(t.ref)}</span>`).join(", ")}</div>` : ""}
        </div>
      </div>`;
    })
    .join("")}</div>`;
}

/* ===== ความเคลื่อนไหว ===== */

function renderActivity(): string {
  const projects = ctx.projects();
  const days = groupByDay(state.activity);
  return `
    <div class="feed-bar">
      <div class="row">
        <wa-select size="s" class="select-sm sr-label" label="กรองตามระบบ" data-activity-project value="${state.project || ALL}">
          <wa-option value="${ALL}">ทุกระบบ</wa-option>
          ${projects.map((p) => `<wa-option value="${esc(p.code)}">${esc(p.code)} · ${esc(p.name)}</wa-option>`).join("")}
        </wa-select>
        <wa-select size="s" class="select-sm sr-label" label="กรองตามผู้ทำ" data-activity-who value="${esc(state.who || ALL)}">
          ${WHO.map(([v, l]) => `<wa-option value="${v}">${l}</wa-option>`).join("")}
          ${state.agents.map((a) => `<wa-option value="agent:${esc(a.id)}">${esc(a.name)}</wa-option>`).join("")}
        </wa-select>
      </div>
      <span class="hint">อัปเดตสด</span>
    </div>
    ${
      days.length
        ? days
            .map(
              ([label, entries]) => `
      <section class="day-group">
        <h2 class="day">${esc(label)}</h2>
        <div class="panel timeline">${entries.map(renderTimelineEntry).join("")}</div>
      </section>`,
            )
            .join("")
        : `<div class="panel empty-sm muted">${state.who || state.project ? "ไม่มีความเคลื่อนไหวที่ตรงกับตัวกรอง" : "ยังไม่มีความเคลื่อนไหว"}</div>`
    }`;
}

/** Local calendar day of a timestamp, e.g. "2026-12-17". */
function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function dayLabel(iso: string): string {
  const key = dayKey(iso);
  if (key === dayKey(new Date().toISOString())) return "วันนี้";
  if (key === dayKey(new Date(Date.now() - 86_400_000).toISOString())) return "เมื่อวาน";
  return new Date(iso).toLocaleDateString("th-TH", { weekday: "long", day: "numeric", month: "long" });
}

/** Entries (newest first) grouped by day, newest day first. */
function groupByDay(entries: ActivityEntry[]): [string, ActivityEntry[]][] {
  const days = new Map<string, [string, ActivityEntry[]]>();
  for (const e of entries) {
    const key = dayKey(e.at);
    if (!days.has(key)) days.set(key, [dayLabel(e.at), []]);
    days.get(key)![1].push(e);
  }
  return [...days.values()];
}

/** One line of the day-grouped feed: who · what, the ระบบ's name under it, the time on the right. */
function renderTimelineEntry(e: ActivityEntry): string {
  const who = e.actor === "agent" && e.agent ? e.agent.name : e.actor === "git" ? "Git" : "ฉัน";
  const icon = e.actor === "agent" && e.agent ? kitAvatar(e.agent.kind, { name: e.agent.name }) : kitAvatar(e.actor === "git" ? "git" : "me");
  const project = e.project ? ctx.projects().find((p) => p.code === e.project) : undefined;
  const time = new Date(e.at);
  return `
    <div class="act">
      ${icon}
      <div class="act-body">
        <div><b>${esc(who)}</b> ${esc(e.text)}</div>
        ${e.project ? `<div class="act-sub">${esc(project ? project.name : e.project)} <span class="mono">${esc(e.project)}</span></div>` : ""}
      </div>
      <time datetime="${esc(e.at)}" title="${esc(time.toLocaleString("th-TH"))}">${esc(time.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }))}</time>
    </div>`;
}

/** One Activity line (ระบบ page timeline); `action` (e.g. a button) goes at the end of the row. */
export function renderActivityEntry(e: ActivityEntry, action = ""): string {
  const who =
    e.actor === "agent" && e.agent
      ? `${esc(e.agent.name)} ${roleTag("agent")}`
      : e.actor === "git"
        ? "Git"
        : "ฉัน";
  const icon =
    e.actor === "agent" && e.agent ? avatar(e.agent.kind, e.agent.name) : kitAvatar(e.actor === "git" ? "git" : "me");
  return `
    <div class="feed-item">
      ${icon}
      <div class="feed-body">
        <div>${esc(e.text)}</div>
        <div class="muted small">${who}${e.project ? ` · <span class="mono">${esc(e.project)}</span>` : ""} · ${ago(e.at)}</div>
      </div>
      ${action}
    </div>`;
}

/* ===== เชื่อมต่อ Agent: three steps side by side ===== */

const connect = {
  /** The furthest step reached: 1 = filling in, 2 = token issued, 3 = waiting for the first heartbeat. */
  step: 1 as 1 | 2 | 3,
  kind: "claude-code" as AgentKind,
  form: { name: "", role: "" as AgentRole | "", project: "", scope: "read-write" as AgentScope },
  agent: null as Agent | null,
  token: "",
  rotated: false,
  /** lastHeartbeatAt when the token was issued; a different one means it connected. */
  beatBefore: null as string | null,
  busy: false,
  error: "",
};

function resetConnect() {
  connect.step = 1;
  connect.agent = null;
  connect.token = "";
  connect.rotated = false;
  connect.beatBefore = null;
  connect.form = { name: "", role: "", project: "", scope: "read-write" };
  connect.error = "";
}

/** The token is shown once: leaving the เชื่อมต่อ sub-tab forgets it and starts over. */
function forgetToken() {
  if (connect.token || connect.agent) resetConnect();
}

const stepNo = (n: number, done: boolean) =>
  `<span class="cstep-no" aria-hidden="true">${done ? '<wa-icon name="check"></wa-icon>' : n}</span>`;

function renderConnectView(): string {
  const connected = !!connect.agent?.lastHeartbeatAt;
  const steps = [
    { done: !!connect.agent, body: connectStep1 },
    { done: connect.step >= 3 || connected, body: connectStep2 },
    { done: connected, body: connectStep3 },
  ];
  return `
    <div class="connect-steps">
      ${steps
        .map(
          (s, i) => `
        <section class="cstep${s.done ? " cstep-done" : ""}${i + 1 > connect.step ? " cstep-later" : ""}" aria-label="ขั้นที่ ${i + 1} จาก 3${s.done ? " · เสร็จแล้ว" : ""}">
          ${s.body(stepNo(i + 1, s.done))}
        </section>`,
        )
        .join("")}
    </div>`;
}

function connectStep1(no: string): string {
  const a = connect.agent;
  if (a) {
    return `
      <div class="cstep-head">${no}<h3>สร้าง Token</h3></div>
      <div class="row">${kitAvatar(a.kind, { size: "l", name: a.name })}<div><b>${esc(a.name)}</b><div class="hint">${esc(ROLES[a.role])} · ${esc(scopeLabel(a))}</div></div></div>
      <div class="hint">สิทธิ์: ${esc(SCOPES[a.scope])}${connect.rotated ? " · ออก token ใหม่แทนตัวเดิมแล้ว" : ""}</div>
      <wa-button size="s" appearance="outlined" class="cstep-action" data-connect-reset>เชื่อมต่อ Agent ตัวอื่น</wa-button>`;
  }
  const f = connect.form;
  const projects = ctx.projects();
  return `
    <div class="cstep-head">${no}<h3>สร้าง Token</h3></div>
    <wa-radio-group id="cxKind" class="kind-grid" label="ประเภท Agent" orientation="horizontal" value="${connect.kind}">${AGENT_KINDS.map(
      (k) => `<wa-radio appearance="button" class="kind" value="${k}">${kitAvatar(k)}<span>${KINDS[k].label}</span></wa-radio>`,
    ).join("")}</wa-radio-group>
    <wa-input id="cxName" size="s" label="ชื่อเรียก" value="${esc(f.name || KINDS[connect.kind].label)}" maxlength="80"></wa-input>
    <wa-radio-group id="cxRole" size="s" label="บทบาท" orientation="horizontal" value="${f.role || defaultRole(connect.kind)}">${(["planner", "implementer"] as const)
      .map((r) => `<wa-radio appearance="button" value="${r}">${ROLES[r]}</wa-radio>`)
      .join("")}</wa-radio-group>
    <wa-select id="cxProject" size="s" label="ผูกกับระบบ (ไม่บังคับ)" value="${esc(f.project || ALL)}"><wa-option value="${ALL}">ทุกระบบ</wa-option>${projects
      .map((p) => `<wa-option value="${esc(p.code)}">${esc(p.code)} · ${esc(p.name)}</wa-option>`)
      .join("")}</wa-select>
    <wa-select id="cxScope" size="s" label="สิทธิ์ของ token" value="${f.scope}">${(["read-write", "read", "write-confirm"] as const)
      .map((s) => `<wa-option value="${s}">${SCOPES[s]}</wa-option>`)
      .join("")}</wa-select>
    ${connect.error ? `<wa-callout variant="danger" size="s" role="alert">${esc(connect.error)}</wa-callout>` : ""}
    <wa-button size="s" variant="brand" class="cstep-action" data-connect-create ${connect.busy ? "loading" : ""}>สร้าง Token</wa-button>`;
}

function connectStep2(no: string): string {
  const head = `<div class="cstep-head">${no}<h3>วางค่านี้ในเครื่องที่ Agent รัน</h3></div>`;
  const a = connect.agent;
  if (!a || !connect.token) return `${head}<p class="hint">สร้าง Token ในขั้นที่ 1 ก่อน แล้วค่าที่ต้องวางจะขึ้นที่นี่</p>`;
  const [first, ...rest] = snippets(a.kind, connect.token);
  return `${head}
    <div class="once-warning" role="note"><wa-icon name="triangle-exclamation"></wa-icon>token แสดงครั้งนี้ครั้งเดียว${connect.rotated ? " — token เดิมใช้ไม่ได้แล้ว" : ""} ออกจากหน้านี้แล้วดูอีกไม่ได้</div>
    <div class="hint">${first![0]}</div>
    <div class="codebox">${snippet(first![1])}</div>
    ${rest.map(([title, code]) => `<details class="cstep-more"><summary>${title}</summary><div class="codebox">${snippet(code)}</div></details>`).join("")}
    <details class="cstep-more"><summary>คำสั่งสำหรับ ${a.kind === "openbot" ? "Instructions ของ agent ใน OpenBot" : "AGENTS.md / CLAUDE.md ของโปรเจกต์"} (บทบาท${esc(ROLES[a.role])})</summary><div class="codebox">${snippet(agentInstructions(a.role))}</div></details>
    ${connect.step === 2 ? '<wa-button size="s" variant="brand" class="cstep-action" data-connect-test>วางแล้ว · ทดสอบ <wa-icon slot="end" name="arrow-right"></wa-icon></wa-button>' : ""}`;
}

function connectStep3(no: string): string {
  const head = `<div class="cstep-head">${no}<h3>ทดสอบ heartbeat</h3></div>`;
  const a = connect.agent;
  if (!a || connect.step < 3) {
    return `${head}<p class="hint">หลังวางค่าแล้ว เปิด Agent แล้วสั่ง “เรียก devboard heartbeat” บอร์ดจะบอกทันทีเมื่อ heartbeat แรกมาถึง</p>`;
  }
  if (a.lastHeartbeatAt) {
    return `${head}
      <wa-callout variant="success" size="s" role="status"><wa-icon slot="icon" name="circle-check"></wa-icon>เชื่อมต่อสำเร็จ — ${esc(a.name)} ส่ง heartbeat มาแล้ว</wa-callout>
      <wa-button size="s" variant="brand" class="cstep-action" data-connect-done>ไปที่ Agents</wa-button>`;
  }
  return `${head}
    <div class="waiting" role="status"><wa-spinner aria-hidden="true"></wa-spinner> รอ ${esc(a.name)} เรียก <code class="mono">heartbeat</code> ครั้งแรก…</div>
    <div class="hint">เปิด Agent แล้วสั่ง “เรียก devboard heartbeat” หรือทดสอบจาก terminal:</div>
    <div class="codebox">${snippet(heartbeatCurl(connect.token))}</div>
    <wa-button size="s" appearance="plain" class="cstep-action" data-connect-back>ย้อนกลับไปขั้นที่ 2</wa-button>`;
}

async function createToken() {
  if (connect.busy) return;
  connect.busy = true;
  ctx.render();
  const f = connect.form;
  try {
    const { agent, token } = await api<{ agent: Agent; token: string }>("/api/agents", {
      method: "POST",
      body: {
        kind: connect.kind,
        name: f.name.trim() || KINDS[connect.kind].label,
        role: f.role || defaultRole(connect.kind),
        scope: f.scope,
        project: f.project || null,
      },
    });
    connect.agent = agent;
    connect.beatBefore = null;
    connect.token = token;
    connect.step = 2;
    connect.error = "";
  } catch (err) {
    connect.error = err instanceof Error ? err.message : String(err);
  }
  connect.busy = false;
  refresh();
}

/** Rotate a token: the new token goes through steps 2 and 3 on the เชื่อมต่อ sub-tab. */
async function rotate(id: string) {
  const agent = state.agents.find((a) => a.id === id);
  if (!agent) return;
  const ok = await ask(`สร้าง token ใหม่ให้ ${agent.name}? token เดิมจะใช้ไม่ได้ทันที`, { confirmLabel: "Rotate token" });
  if (ok === null) return;
  try {
    const res = await api<{ agent: Agent; token: string }>(`/api/agents/${id}/rotate`, { method: "POST", body: {} });
    resetConnect();
    connect.beatBefore = res.agent.lastHeartbeatAt;
    connect.agent = { ...res.agent, lastHeartbeatAt: null };
    connect.token = res.token;
    connect.rotated = true;
    connect.step = 2;
    // Set the hash first; refresh on hashchange keeps the token because the view is เชื่อมต่อ.
    if (location.hash !== "#/agents/connect") location.hash = "#/agents/connect";
    else ctx.render();
  } catch (err) {
    ctx.toast(err instanceof Error ? err.message : String(err));
  }
}

/**
 * Set how the board wakes this Agent: a command such as `openbot-cli run devboard`;
 * the board appends `<ข้อความ> --id <key>`. Words are split on spaces (no quoting).
 */
async function editDispatch(id: string) {
  const agent = state.agents.find((a) => a.id === id);
  if (!agent) return;
  const current = agent.dispatch?.join(" ");
  const typed = await ask(`ช่องทางปลุก ${agent.name}`, {
    confirmLabel: "บันทึก",
    input: { label: "คำสั่ง (บอร์ดต่อท้ายด้วย <ข้อความ> --id <key>)", placeholder: current ?? "openbot-cli run devboard" },
  });
  if (typed === null) return;
  await saveDispatch(agent, typed.split(/\s+/).filter(Boolean));
}

async function clearDispatch(id: string) {
  const agent = state.agents.find((a) => a.id === id);
  if (!agent) return;
  const ok = await ask(`ปิดการปลุก ${agent.name}? Agent จะต้องเช็ก get_request เอง`, { confirmLabel: "ปิดการปลุก" });
  if (ok === null) return;
  await saveDispatch(agent, null);
}

async function saveDispatch(agent: Agent, dispatch: string[] | null) {
  try {
    await api(`/api/agents/${agent.id}`, { method: "PATCH", body: { dispatch } });
    ctx.toast(dispatch ? `ตั้งช่องทางปลุก ${agent.name} แล้ว` : `ปิดการปลุก ${agent.name} แล้ว`);
  } catch (err) {
    ctx.toast(err instanceof Error ? err.message : String(err));
  }
  refresh();
}

async function revoke(id: string) {
  const agent = state.agents.find((a) => a.id === id);
  if (!agent) return;
  const ok = await ask(`Revoke ${agent.name}? Agent จะเรียกบอร์ดไม่ได้อีก (ประวัติยังอยู่)`, { confirmLabel: "Revoke", danger: true });
  if (ok === null) return;
  try {
    await api(`/api/agents/${id}`, { method: "DELETE" });
    ctx.toast(`Revoke ${agent.name} แล้ว`);
  } catch (err) {
    ctx.toast(err instanceof Error ? err.message : String(err));
  }
  refresh();
}

/* ===== Config snippets ===== */

function mcpUrl() {
  return `${location.origin}/mcp`;
}

function snippets(kind: AgentKind, token: string): [string, string][] {
  const url = mcpUrl();
  const taskQueue = taskQueueSnippet(connect.agent?.project ?? null);
  switch (kind) {
    case "openbot":
      return [
        ["ใน OpenBot: Marketplace → Apps → Add MCP server", `Name:    devboard\nURL:     ${url}\nHeader:  Authorization: Bearer ${token}`],
      ];
    case "claude-code":
      return [
        ["Terminal — เพิ่ม MCP server ให้ Claude Code", `claude mcp add --transport http devboard ${url} \\\n  --header "Authorization: Bearer ${token}"`],
        taskQueue,
      ];
    case "opencode":
      return [
        [
          "~/.config/opencode/opencode.json",
          `{\n  "mcp": {\n    "devboard": {\n      "type": "remote",\n      "url": "${url}",\n      "headers": { "Authorization": "Bearer ${token}" }\n    }\n  }\n}`,
        ],
        taskQueue,
      ];
    case "codex":
      return [
        ["~/.codex/config.toml", `[mcp_servers.devboard]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${token}" }`],
      ];
    case "cursor":
      return [
        [
          ".cursor/mcp.json",
          `{\n  "mcpServers": {\n    "devboard": {\n      "url": "${url}",\n      "headers": { "Authorization": "Bearer ${token}" }\n    }\n  }\n}`,
        ],
      ];
    case "custom":
      return [
        [
          "REST — ส่งความคืบหน้าเข้า Activity",
          `curl -X POST ${location.origin}/api/activity \\\n  -H "Authorization: Bearer ${token}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"project":"INV-POS","text":"เสร็จ 3/5 เคส"}'`,
        ],
        ["หรือใช้ MCP (Streamable HTTP)", `URL:     ${url}\nHeader:  Authorization: Bearer ${token}`],
      ];
  }
}

/**
 * `.claude/task-queue.md` for /run-task-queue and /pick-task (kind devboard), filled in
 * for the ระบบ the Agent is bound to. Same text as `GET /api/task-queue.md?project=CODE`.
 */
function taskQueueSnippet(code: string | null): [string, string] {
  const project = code ? ctx.projects().find((p) => p.code === code) : undefined;
  const config = taskQueueConfig(project ? { code: project.code, repoLink: project.links.repo } : undefined);
  const download = `${location.origin}/api/task-queue.md${project ? `?project=${encodeURIComponent(project.code)}` : ""}`;
  return [
    `&lt;repo&gt;/.claude/task-queue.md — ให้ /run-task-queue และ /pick-task ใช้บอร์ดเป็น tracker (kind devboard) · หรือ <code>curl -s ${esc(download)} &gt; .claude/task-queue.md</code> แล้วรัน /setup-task-queue`,
    config,
  ];
}

function heartbeatCurl(token: string) {
  return `curl -s ${mcpUrl()} \\\n  -H "Authorization: Bearer ${token}" \\\n  -H "Content-Type: application/json" \\\n  -H "Accept: application/json, text/event-stream" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"heartbeat","arguments":{}}}'`;
}

/* ===== Events ===== */

function onClick(e: MouseEvent) {
  const t = (e.target as HTMLElement).closest<HTMLElement>(
    "[data-agent-rotate],[data-agent-dispatch],[data-agent-dispatch-off],[data-agent-revoke],[data-agent-history]," +
      "[data-connect-reset],[data-connect-create],[data-connect-test],[data-connect-back],[data-connect-done]",
  );
  if (!t) return;
  const d = t.dataset;
  if (d.agentRotate) rotate(d.agentRotate);
  else if (d.agentDispatch) editDispatch(d.agentDispatch);
  else if (d.agentDispatchOff) clearDispatch(d.agentDispatchOff);
  else if (d.agentRevoke) revoke(d.agentRevoke);
  else if (d.agentHistory) {
    state.who = `agent:${d.agentHistory}`;
    state.project = "";
    location.hash = "#/activity";
  } else if (d.connectReset !== undefined) {
    resetConnect();
    ctx.render();
  } else if (d.connectCreate !== undefined) createToken();
  else if (d.connectTest !== undefined) {
    connect.step = 3;
    ctx.render(); // the first heartbeat arrives live (onAgentChange)
  } else if (d.connectBack !== undefined) {
    connect.step = 2;
    ctx.render();
  } else if (d.connectDone !== undefined) {
    resetConnect();
    location.hash = "#/agents";
  }
}

const valueOf = (t: HTMLElement) => (t as unknown as { value: string }).value;

function onChange(e: Event) {
  const t = e.target as HTMLElement;
  if (t.id === "cxKind") {
    const before = KINDS[connect.kind].label;
    connect.kind = valueOf(t) as AgentKind;
    // A name the owner did not type follows the kind.
    if (!connect.form.name || connect.form.name === before) connect.form.name = "";
    connect.form.role = "";
    return ctx.render();
  }
  if (t.id === "cxRole") connect.form.role = valueOf(t) as AgentRole;
  else if (t.id === "cxProject") connect.form.project = valueOf(t) === ALL ? "" : valueOf(t);
  else if (t.id === "cxScope") connect.form.scope = valueOf(t) as AgentScope;
  else if (t.matches("[data-activity-project]")) {
    state.project = valueOf(t) === ALL ? "" : valueOf(t);
    refresh();
  } else if (t.matches("[data-activity-who]")) {
    state.who = valueOf(t) === ALL ? "" : valueOf(t);
    refresh();
  }
}

function onInput(e: Event) {
  const t = e.target as HTMLElement;
  if (t.id === "cxName") connect.form.name = valueOf(t);
}

/* ===== Helpers ===== */

function defaultRole(kind: AgentKind): AgentRole {
  return kind === "openbot" ? "planner" : "implementer";
}

function avatar(kind: AgentKind, name?: string) {
  return kitAvatar(kind, { name });
}

function roleTag(label: string) {
  return `<wa-tag size="xs" appearance="outlined" class="role-tag">${esc(label)}</wa-tag>`;
}


function errorPanel() {
  return `<div class="panel empty"><h2>โหลดข้อมูลไม่สำเร็จ</h2><p class="muted">${esc(state.error)}</p></div>`;
}
