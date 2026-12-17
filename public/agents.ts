import {
  AGENT_KINDS,
  type ActivityEntry,
  type Agent,
  type AgentKind,
  type AgentRole,
  type AgentScope,
  type AgentStatus,
} from "../src/core/agent-domain.ts";
import type { Project, Ticket } from "../src/core/domain.ts";
import type { PublishedChange } from "../src/core/changes.ts";
import { agentInstructions } from "../src/core/agent-instructions.ts";
import { taskQueueConfig } from "../src/core/task-queue-config.ts";
import { ask, avatar as kitAvatar, pill, type Tone } from "./kit.ts";
import { ago, api, esc, snippet } from "./format.ts";
import { renderMachines } from "./machines.ts";

/**
 * Agents page, connect-an-Agent dialog and the Activity feed.
 * Talks only to the REST adapter, like the rest of the page.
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

const STATUSES: Record<AgentStatus, { label: string; tone: Tone }> = {
  working: { label: "กำลังทำงาน", tone: "success" },
  waiting: { label: "รอคุณ", tone: "warning" },
  idle: { label: "ว่าง", tone: "brand" },
  offline: { label: "ออฟไลน์", tone: "neutral" },
};

const FILTERS = [
  ["", "ทั้งหมด"],
  ["agent", "Agent"],
  ["me", "ฉัน"],
  ["git", "Git"],
] as const;

const state = {
  agents: [] as Agent[],
  tools: [] as Tool[],
  activity: [] as ActivityEntry[],
  actor: "" as string,
  project: "" as string,
  error: "",
};

let ctx: AgentsContext;

export const agentViews = [
  { id: "activity", label: "ความเคลื่อนไหว", render: renderActivity },
  { id: "agents", label: "Agents", render: renderAgents },
  { id: "agents/machines", label: "เครื่อง", render: renderMachinesView },
  { id: "agents/connect", label: "เชื่อมต่อ Agent", render: renderConnectView },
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

async function loadActivity() {
  const q = new URLSearchParams();
  if (state.actor) q.set("actor", state.actor);
  if (state.project) q.set("project", state.project);
  state.activity = (await api<{ activity: ActivityEntry[] }>(`/api/activity?${q}`)).activity;
}

/** Refresh what the visible view needs, then re-render (`live`: through the render guard). */
async function refresh(live: boolean | Event = false) {
  const view = ctx.currentViewId();
  if (!isAgentsView(view) && view !== "project") return;
  try {
    await loadAgents();
    if (view === "activity") await loadActivity();
    state.error = "";
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err);
  }
  if (live === true) ctx.liveRender();
  else ctx.render();
}

export function initAgents(context: AgentsContext) {
  ctx = context;
  document.body.insertAdjacentHTML("beforeend", CONNECT_DIALOG);
  // However it closes (✕, Esc, buttons), the token shown once is forgotten.
  connect.dialog.addEventListener("wa-after-hide", (e) => {
    if (e.target === connect.dialog) connect.token = "";
  });
  document.addEventListener("click", onClick);
  document.addEventListener("change", onChange);
  window.addEventListener("hashchange", refresh);
  // Changes arrive live (onAgentChange). Only the passage of time is not pushed:
  // an Agent turns ออฟไลน์ after 15 min without a heartbeat, and "n นาทีที่แล้ว" ages.
  setInterval(() => {
    if (!document.hidden) refresh(true);
  }, 60_000);
  refresh();
}

/** Apply a pushed change to what this page shows. */
export function onAgentChange(change: PublishedChange) {
  if (change.type === "agent.changed") {
    const agent = change.data as Agent;
    const i = state.agents.findIndex((a) => a.id === agent.id);
    if (i === -1) state.agents.push(agent);
    else state.agents[i] = agent;
    // A heartbeat newer than the one before the token was issued = the new token works.
    const fresh = agent.lastHeartbeatAt && agent.lastHeartbeatAt !== connect.beatBefore;
    if (connect.agent?.id === agent.id && fresh && !connect.agent.lastHeartbeatAt) {
      connect.agent = agent;
      if (connect.dialog.open && connect.step === 3) {
        renderConnect();
        ctx.toast(`${agent.name} เชื่อมต่อแล้ว`);
      }
    }
  } else if (change.type === "agent.removed") {
    const { id } = change.data as { id: string };
    state.agents = state.agents.filter((a) => a.id !== id);
  } else if (change.type === "activity.added") {
    const entry = change.data as ActivityEntry;
    const shown =
      (!state.actor || entry.actor === state.actor) && (!state.project || entry.project === state.project);
    if (!shown || state.activity.some((e) => e.id === entry.id)) return;
    state.activity = [entry, ...state.activity].slice(0, 200);
  } else return;
  const view = ctx.currentViewId();
  if (isAgentsView(view) || (view === "project" && change.type !== "activity.added")) ctx.liveRender();
}

/** After a reconnect: changes may have been missed, refetch. */
export function resyncAgents() {
  refresh(true);
}

/* ===== Agents page ===== */

function renderAgents(): string {
  if (state.error) return errorPanel();
  const cards = state.agents.map(renderAgentCard).join("");
  return `
    <div class="stack">
      <div class="grid-cards">
        ${cards}
        ${connectTile()}
      </div>
    </div>`;
}

const connectTile = () => `
  <wa-button class="connect-tile" appearance="outlined" data-agent-connect>
    <wa-icon slot="start" name="bolt"></wa-icon>เชื่อมต่อ Agent ใหม่
  </wa-button>`;

/** Sub-tab เครื่อง: the machines registered to take runs (ADR-0007). */
function renderMachinesView(): string {
  return `<div class="stack">${renderMachines()}</div>`;
}

/** Sub-tab เชื่อมต่อ Agent: start the connect steps, and what a connected Agent can call. */
function renderConnectView(): string {
  if (state.error) return errorPanel();
  return `
    <div class="stack">
      <div class="grid-cards">${connectTile()}</div>
      <section class="panel section">
        <h2 class="section-title">MCP Tools ที่ Agent ใช้ได้</h2>
        <p class="muted small">Endpoint <code>${esc(mcpUrl())}</code> · Streamable HTTP · ส่ง <code>Authorization: Bearer &lt;token&gt;</code></p>
        <div class="tool-grid">
          ${state.tools
            .map(
              (t) => `
            <div class="tool">
              <div class="tool-head"><code>${esc(t.name)}</code><span class="muted">${esc(t.group)}${t.readOnly ? " · อ่าน" : " · เขียน"}</span></div>
              <div class="muted">${esc(t.description)}</div>
            </div>`,
            )
            .join("")}
        </div>
      </section>
    </div>`;
}

function renderAgentCard(a: Agent): string {
  const s = STATUSES[a.status];
  const project = a.project ? ctx.projects().find((p) => p.code === a.project) : undefined;
  return `
    <article class="agent-card">
      <div class="agent-head">
        ${avatar(a.kind, a.name)}
        <div class="agent-name">
          <h3>${esc(a.name)} ${roleTag(ROLES[a.role])}</h3>
          <div class="muted small">${esc(KINDS[a.kind].label)}${a.host ? " · เครื่อง " + esc(a.host) : ""}</div>
        </div>
        ${pill(s.tone, s.label, { dot: true })}
      </div>
      <dl class="agent-facts">
        <dt>ระบบ</dt><dd>${a.project ? `<wa-tag size="xs" class="code-tag">${esc(a.project)}</wa-tag> ${project ? esc(project.name) : ""}` : "—"}</dd>
        <dt>งานปัจจุบัน</dt><dd>${a.task ? esc(a.task) : "—"}</dd>
        <dt>Heartbeat</dt><dd>${a.lastHeartbeatAt ? ago(a.lastHeartbeatAt) : "ยังไม่เคยส่ง"}</dd>
        <dt>สิทธิ์</dt><dd>${esc(SCOPES[a.scope])}</dd>
        <dt>อัปเดตที่ส่งมา</dt><dd>${a.events} ครั้ง</dd>
        <dt>ช่องทางปลุก</dt><dd>${
          a.dispatch
            ? `<code class="mono small">${esc(a.dispatch.join(" "))}</code>`
            : '<span class="muted">— ไม่มี (Agent เช็กเองด้วย get_request)</span>'
        }</dd>
      </dl>
      <div class="agent-actions">
        <wa-button size="s" appearance="outlined" data-agent-history="${esc(a.id)}">ดูความเคลื่อนไหว</wa-button>
        <wa-button size="s" appearance="outlined" data-agent-dispatch="${esc(a.id)}">${a.dispatch ? "แก้ช่องทางปลุก" : "ตั้งช่องทางปลุก"}</wa-button>
        ${a.dispatch ? `<wa-button size="s" appearance="outlined" data-agent-dispatch-off="${esc(a.id)}">ปิดการปลุก</wa-button>` : ""}
        <wa-button size="s" appearance="outlined" data-agent-rotate="${esc(a.id)}">Rotate token</wa-button>
        <wa-button size="s" appearance="outlined" variant="danger" class="push-end" data-agent-revoke="${esc(a.id)}">Revoke</wa-button>
      </div>
    </article>`;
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
      const s = STATUSES[a.status];
      const cards = tickets.filter((t) => t.by === a.name && (t.status === "in-progress" || t.status === "in-review"));
      return `
      <div class="feed-item project-agent">
        ${avatar(a.kind, a.name)}
        <div class="feed-body">
          <div><b>${esc(a.name)}</b> ${roleTag(ROLES[a.role])} ${pill(s.tone, s.label, { dot: true })}</div>
          <div class="muted small">${esc(KINDS[a.kind].label)}${a.host ? " · เครื่อง " + esc(a.host) : ""} · Heartbeat ${a.lastHeartbeatAt ? ago(a.lastHeartbeatAt) : "ยังไม่เคยส่ง"}</div>
          ${a.task ? `<div class="small">${esc(a.task)}</div>` : ""}
          ${cards.length ? `<div class="muted small">ถือ ${cards.map((t) => `<span class="mono">${esc(t.ref)}</span>`).join(", ")}</div>` : ""}
        </div>
      </div>`;
    })
    .join("")}</div>`;
}

/* ===== Activity feed ===== */

function renderActivity(): string {
  if (state.error) return errorPanel();
  const projects = ctx.projects();
  return `
    <div class="stack">
      <div class="feed-bar">
        <wa-button-group label="กรองตามผู้ทำ">
          ${FILTERS.map(
            ([k, l]) =>
              `<wa-button size="s" ${state.actor === k ? 'variant="brand" appearance="filled" aria-pressed="true"' : 'appearance="outlined" aria-pressed="false"'} data-activity-actor="${k}">${l}</wa-button>`,
          ).join("")}
        </wa-button-group>
        <wa-select size="s" class="select-sm sr-label" label="กรองตามระบบ" data-activity-project value="${state.project || ALL}">
          <wa-option value="${ALL}">ทุกระบบ</wa-option>
          ${projects.map((p) => `<wa-option value="${esc(p.code)}">${esc(p.code)} · ${esc(p.name)}</wa-option>`).join("")}
        </wa-select>
      </div>
      <div class="panel feed">
        ${state.activity.map((e) => renderActivityEntry(e)).join("") || '<div class="empty-sm muted">ยังไม่มีความเคลื่อนไหว</div>'}
      </div>
    </div>`;
}

/** One Activity line; `action` (e.g. a button) goes at the end of the row. */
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

/* ===== Connect an Agent (3 steps) ===== */

const CONNECT_DIALOG = `
  <wa-dialog id="connectDialog" label="เชื่อมต่อ Agent" class="dialog-wide" style="--width: 680px">
    <div class="form" id="connectBody"></div>
    <div slot="footer" class="dialog-actions" id="connectFoot"></div>
  </wa-dialog>`;

const connect = {
  get dialog() {
    return document.getElementById("connectDialog") as HTMLElement & { open: boolean };
  },
  step: 1 as 1 | 2 | 3,
  kind: "claude-code" as AgentKind,
  agent: null as Agent | null,
  token: "",
  rotated: false,
  /** lastHeartbeatAt when the token was issued; a different one means it connected. */
  beatBefore: null as string | null,
  error: "",
};

function openConnect() {
  connect.step = 1;
  connect.agent = null;
  connect.token = "";
  connect.rotated = false;
  connect.error = "";
  renderConnect();
  connect.dialog.open = true;
}

function renderConnect() {
  const body = document.getElementById("connectBody")!;
  const foot = document.getElementById("connectFoot")!;
  const bar = `<div class="steps" role="img" aria-label="ขั้นที่ ${connect.step} จาก 3">${[1, 2, 3].map((i) => `<span class="${i <= connect.step ? "on" : ""}"></span>`).join("")}</div>`;
  const error = connect.error ? `<wa-callout variant="danger" size="s" role="alert">${esc(connect.error)}</wa-callout>` : "";

  if (connect.step === 1) {
    body.innerHTML = `${bar}
      <wa-radio-group id="cxKind" class="kind-grid" label="1. เลือกประเภท Agent" orientation="horizontal" value="${connect.kind}">${AGENT_KINDS.map(
        (k) => `<wa-radio appearance="button" class="kind" value="${k}">${avatar(k)}<span>${KINDS[k].label}</span></wa-radio>`,
      ).join("")}</wa-radio-group>
      <div class="grid-2">
        <wa-input id="cxName" label="ชื่อเรียก" value="${esc(KINDS[connect.kind].label)}" maxlength="80"></wa-input>
        <wa-select id="cxRole" label="บทบาท" value="${defaultRole(connect.kind)}">${(["implementer", "planner"] as const)
          .map((r) => `<wa-option value="${r}">${ROLES[r]}</wa-option>`)
          .join("")}</wa-select>
      </div>
      <div class="grid-2">
        <wa-select id="cxProject" label="ผูกกับระบบ (ไม่บังคับ)" value="${ALL}"><wa-option value="${ALL}">— ทุกระบบ —</wa-option>${ctx
          .projects()
          .map((p) => `<wa-option value="${esc(p.code)}">${esc(p.code)} · ${esc(p.name)}</wa-option>`)
          .join("")}</wa-select>
        <wa-select id="cxScope" label="สิทธิ์ของ token" value="read-write">${(["read-write", "read", "write-confirm"] as const)
          .map((s) => `<wa-option value="${s}">${SCOPES[s]}</wa-option>`)
          .join("")}</wa-select>
      </div>${error}`;
    foot.innerHTML = `<wa-button appearance="outlined" data-connect-close>ยกเลิก</wa-button>
      <wa-button variant="brand" data-connect-create>สร้าง Token →</wa-button>`;
    return;
  }

  const agent = connect.agent!;
  if (connect.step === 2) {
    body.innerHTML = `${bar}
      <p><b>2. วางค่านี้ในเครื่องที่ Agent รัน</b> — <span class="warn-text">token แสดงครั้งนี้ครั้งเดียว</span>${connect.rotated ? " (token เดิมใช้ไม่ได้แล้ว)" : ""}</p>
      ${snippets(agent.kind, connect.token)
        .map(([title, code]) => `<div class="muted">${title}</div>${snippet(code)}`)
        .join("")}
      <div class="muted">แนะนำ: ใส่ใน ${agent.kind === "openbot" ? "Instructions ของ agent ใน OpenBot" : "<code>AGENTS.md</code> / <code>CLAUDE.md</code> ของโปรเจกต์"} (บทบาท${ROLES[agent.role]})</div>
      ${snippet(agentInstructions(agent.role))}`;
    foot.innerHTML = `<wa-button appearance="outlined" data-connect-close>ปิด</wa-button>
      <wa-button variant="brand" data-connect-test>ทดสอบการเชื่อมต่อ →</wa-button>`;
    return;
  }

  const ok = agent.lastHeartbeatAt !== null;
  body.innerHTML = `${bar}
    <p><b>3. ทดสอบ heartbeat</b></p>
    ${
      ok
        ? `<wa-callout variant="success" role="status"><wa-icon slot="icon" name="check"></wa-icon>เชื่อมต่อสำเร็จ — ${esc(agent.name)} ส่ง heartbeat มาแล้ว</wa-callout>`
        : `<div class="waiting" role="status"><wa-spinner aria-hidden="true"></wa-spinner> รอ ${esc(agent.name)} เรียก <code>heartbeat</code> ครั้งแรก…</div>
           <div class="muted">เปิด Agent แล้วสั่ง “เรียก devboard heartbeat” หรือทดสอบจาก terminal:</div>
           ${snippet(heartbeatCurl(connect.token))}`
    }`;
  foot.innerHTML = ok
    ? `<wa-button variant="brand" data-connect-close>เสร็จ</wa-button>`
    : `<wa-button appearance="outlined" data-connect-back>ย้อนกลับ</wa-button>`;
}

async function createToken() {
  const value = (id: string) => {
    const v = (document.getElementById(id) as unknown as { value: string }).value.trim();
    return v === ALL ? "" : v;
  };
  try {
    const { agent, token } = await api<{ agent: Agent; token: string }>("/api/agents", {
      method: "POST",
      body: {
        kind: connect.kind,
        name: value("cxName") || KINDS[connect.kind].label,
        role: value("cxRole"),
        scope: value("cxScope"),
        project: value("cxProject") || null,
      },
    });
    connect.agent = agent;
    connect.beatBefore = null;
    connect.token = token;
    connect.step = 2;
    connect.error = "";
    refresh();
  } catch (err) {
    connect.error = err instanceof Error ? err.message : String(err);
  }
  renderConnect();
}

async function rotate(id: string) {
  const agent = state.agents.find((a) => a.id === id);
  if (!agent) return;
  const ok = await ask(`สร้าง token ใหม่ให้ ${agent.name}? token เดิมจะใช้ไม่ได้ทันที`, { confirmLabel: "Rotate token" });
  if (ok === null) return;
  try {
    const res = await api<{ agent: Agent; token: string }>(`/api/agents/${id}/rotate`, { method: "POST", body: {} });
    connect.beatBefore = res.agent.lastHeartbeatAt;
    connect.agent = { ...res.agent, lastHeartbeatAt: null };
    connect.token = res.token;
    connect.rotated = true;
    connect.step = 2;
    connect.error = "";
    renderConnect();
    connect.dialog.open = true;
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
    "[data-agent-connect],[data-agent-rotate],[data-agent-dispatch],[data-agent-dispatch-off],[data-agent-revoke],[data-agent-history],[data-activity-actor]," +
      "[data-connect-close],[data-connect-create],[data-connect-test],[data-connect-back]",
  );
  if (!t) return;
  const d = t.dataset;
  if (d.agentConnect !== undefined) openConnect();
  else if (d.agentRotate) rotate(d.agentRotate);
  else if (d.agentDispatch) editDispatch(d.agentDispatch);
  else if (d.agentDispatchOff) clearDispatch(d.agentDispatchOff);
  else if (d.agentRevoke) revoke(d.agentRevoke);
  else if (d.agentHistory) {
    state.actor = "agent";
    location.hash = "#/activity";
  } else if (d.activityActor !== undefined) {
    state.actor = d.activityActor;
    refresh();
  } else if (d.connectClose !== undefined) {
    connect.token = "";
    connect.dialog.open = false;
  } else if (d.connectCreate !== undefined) createToken();
  else if (d.connectTest !== undefined) {
    connect.step = 3;
    renderConnect(); // the first heartbeat arrives live (onAgentChange)
  } else if (d.connectBack !== undefined) {
    connect.step = 2;
    renderConnect();
  }
}

function onChange(e: Event) {
  const t = e.target as HTMLElement;
  if (t.id === "cxKind") {
    connect.kind = (t as unknown as { value: string }).value as AgentKind;
    return renderConnect();
  }
  if (t.matches("[data-activity-project]")) {
    const v = (t as unknown as { value: string }).value;
    state.project = v === ALL ? "" : v;
    refresh();
  }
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

/** `<wa-option value="">` cannot be chosen, so "all" gets a value of its own. */
const ALL = "__all";

function errorPanel() {
  return `<div class="panel empty"><h2>โหลดข้อมูลไม่สำเร็จ</h2><p class="muted">${esc(state.error)}</p></div>`;
}

