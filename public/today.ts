import type { ActivityEntry, Agent, AgentStatus } from "../src/core/agent-domain.ts";
import type { PublishedChange } from "../src/core/changes.ts";
import type { Project } from "../src/core/domain.ts";
import type { Plan } from "../src/core/plan-domain.ts";
import { REQUEST_TYPE_LABELS, type InboxRequest } from "../src/core/request-domain.ts";
import { agentList, agentStatusPill, agentTickets, workingTickets } from "./agents.ts";
import { attentionItems, inboxRequests } from "./inbox.ts";
import { pendingPlans } from "./plans.ts";
import { systemCard } from "./system-card.ts";
import { avatar, hl, pageHead, stepBar } from "./kit.ts";
import { ago, api, esc, latestOnly, ticketHref } from "./format.ts";

/**
 * หน้า "วันนี้" (spec "หน้า วันนี้"), the board's first page: one sentence on
 * what waits for the owner and what the Agents are doing, a serif line on what
 * to clear first, then the cards — รอคุณ, Agent ตอนนี้, ระบบ, เมื่อกี้.
 *
 * Everything is put together from data the page already loads: todos and
 * ต้องโฟกัส from inbox.ts, plans from plans.ts, Agents and their Tickets from
 * agents.ts, ระบบ from app.ts. Only the last few Activity lines are fetched
 * here. Those modules re-render on their own live changes; this one follows
 * `activity.added`.
 */

export type TodayContext = {
  projects(): Project[];
  loadError(): string;
  /** Re-render for a pushed change; waits while the owner is typing. */
  liveRender(): void;
  /** The visible view's id. */
  currentViewId(): string;
};

const RECENT = 4;

const state = {
  recent: [] as ActivityEntry[],
  loaded: false,
};

let ctx: TodayContext;

export const todayViews = [{ id: "today", label: "วันนี้", render: renderToday }];

export function initToday(context: TodayContext) {
  ctx = context;
  window.addEventListener("hashchange", () => ctx.currentViewId() === "today" && refresh());
  refresh();
}

const beginRefresh = latestOnly();

async function refresh() {
  const newest = beginRefresh();
  try {
    const { activity } = await api<{ activity: ActivityEntry[] }>(`/api/activity?limit=${RECENT}`);
    if (!newest()) return;
    state.recent = activity.slice(0, RECENT);
    state.loaded = true;
  } catch {
    return; // keep what is shown; the next change or resync tries again
  }
  if (ctx.currentViewId() === "today") ctx.liveRender();
}

export function onTodayChange(change: PublishedChange) {
  if (change.type !== "activity.added") return;
  const entry = change.data as ActivityEntry;
  if (state.recent.some((e) => e.id === entry.id)) return;
  state.recent = [entry, ...state.recent].slice(0, RECENT);
  if (ctx.currentViewId() === "today") ctx.liveRender();
}

export function resyncToday() {
  refresh();
}

/* ===== What waits for the owner ===== */

/** One รอคุณ item: an open todo or a plan waiting for review. */
type Waiting = { todo?: InboxRequest; plan?: Plan; blocking: boolean; createdAt: string };

/** Everything waiting, in the pile's order: what an Agent is stopped on first, then by age. */
function waiting(): Waiting[] {
  const all: Waiting[] = [
    ...inboxRequests()
      .filter((r) => r.status === "open")
      .map((r) => ({ todo: r, blocking: r.blocking, createdAt: r.createdAt })),
    ...pendingPlans().map((p) => ({ plan: p, blocking: false, createdAt: p.createdAt })),
  ];
  const byAge = (a: Waiting, b: Waiting) => Date.parse(a.createdAt) - Date.parse(b.createdAt);
  return [...all.filter((w) => w.blocking).sort(byAge), ...all.filter((w) => !w.blocking).sort(byAge)];
}

const projectName = (code: string) => ctx.projects().find((p) => p.code === code)?.name ?? code;

/** "12 นาที" from "12 นาทีที่แล้ว", for "หยุดรอ … มา 12 นาที". */
const since = (iso: string) => ago(iso).replace(/ที่แล้ว$/, "");

/* ===== The sentence ===== */

/** The ระบบ the Agents hold the most in-progress Tickets of; else the one a working Agent names. */
function busiestSystem(): string | null {
  const counts = new Map<string, number>();
  for (const t of workingTickets()) counts.set(t.project, (counts.get(t.project) ?? 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1])[0];
  if (top) return top[0];
  return agentList().find((a) => a.status === "working" && a.project)?.project ?? null;
}

function title(items: Waiting[]): string {
  const tickets = workingTickets().length;
  const working = agentList().filter((a) => a.status === "working").length;
  const system = busiestSystem();
  const doing = tickets
    ? `Agent กำลัง ${hl("mint", `ทำ ${tickets} Ticket`)}`
    : working
      ? `${hl("mint", `${working} Agent`)} กำลังทำงาน`
      : "";
  const forSystem = doing && system ? ` ให้ ${hl("sun", projectName(system))}` : "";
  if (items.length) {
    const head = `มี ${hl("coral", `${items.length} เรื่อง`)} รอคุณ`;
    return doing ? `${head} ส่วน ${doing}${forSystem}` : head;
  }
  if (doing) return `ไม่มีอะไรรอคุณ — ${doing}${forSystem}`;
  return "วันนี้ยังเงียบ — ไม่มีอะไรรอคุณ";
}

/** At most three things, in order: the oldest todo an Agent is stopped on → a plan to review → the ระบบ quiet longest. */
function lede(items: Waiting[]): string {
  const parts: string[] = [];
  const stopped = items.find((w) => w.todo?.blocking)?.todo;
  if (stopped) {
    const who = stopped.agent?.name ?? "Agent";
    const age = since(stopped.createdAt);
    const waited = age === "เมื่อกี้" ? `${who} เพิ่งหยุดรอ “${stopped.title}”` : `${who} หยุดรอ “${stopped.title}” มา ${age}`;
    parts.push(`${waited} เคลียร์เรื่องนี้ก่อน`);
  }
  const plan = items.find((w) => w.plan)?.plan;
  if (plan) {
    const from = plan.agent ? ` ที่ ${plan.agent.name} ส่งมา` : "";
    parts.push(`${parts.length ? "แล้วค่อยตรวจ" : "ตรวจ"}แผน “${plan.title}”${from}`);
  }
  const quiet = attentionItems()
    .filter((p) => p.stale)
    .sort((a, b) => b.daysSinceUpdate - a.daysSinceUpdate)[0];
  if (quiet) parts.push(`${quiet.name} นิ่งมา ${quiet.daysSinceUpdate} วันแล้ว`);
  if (parts.length) return parts.join(" ");
  if (items.length) return "เริ่มจากเรื่องที่เก่าที่สุดในกองรอคุณ";
  const working = agentList().some((a) => a.status === "working");
  return working ? "Agent ทำงานต่อได้หมด เรื่องใหม่ที่ Agent ฝากมาจะขึ้นที่นี่" : "ไม่มี Agent ทำงานอยู่ — หยิบงานจากคิวให้ Agent ได้";
}

/* ===== Page ===== */

const DAY = new Intl.DateTimeFormat("th-TH", { weekday: "long", day: "numeric", month: "long" });

function renderToday(): string {
  // The page may render once before initToday.
  if (!ctx) return "";
  const items = waiting();
  return `
    <div class="page today-page">
      ${pageHead({ eyebrow: DAY.format(new Date()), title: title(items), lede: lede(items) })}
      ${renderWaiting(items)}
      ${renderAgents()}
      ${renderSystems()}
      ${renderRecent()}
    </div>`;
}

function section(heading: string, link: { href: string; label: string }, body: string, aside = ""): string {
  return `
    <section class="today-sec">
      <div class="sec-head"><h2>${esc(heading)}</h2>${aside}<span class="spacer"></span><a class="link" href="${link.href}">${esc(link.label)} <wa-icon name="arrow-right"></wa-icon></a></div>
      ${body}
    </section>`;
}

/* ----- รอคุณ ----- */

function renderWaiting(items: Waiting[]): string {
  const body = items.length
    ? `<div class="today-todos">${items.slice(0, 3).map(waitingCard).join("")}</div>`
    : `<div class="panel empty-sm muted">${
        agentList().some((a) => a.status === "working") ? "ไม่มีอะไรรอคุณ — Agent ทำงานต่อได้หมด" : "ไม่มีอะไรรอคุณ"
      }</div>`;
  const more = items.length > 3 ? `<span class="hint">และอีก ${items.length - 3} เรื่อง</span>` : "";
  return section("รอคุณ", { href: "#/inbox", label: "ดูทั้งหมด" }, body, more);
}

/** Card colour by kind: an Agent waiting = coral, a plan = lilac, a decision = sun, the rest paper. */
function waitingCard(w: Waiting): string {
  if (w.plan) {
    const p = w.plan;
    const drafts = p.tickets.filter((t) => t.status === "draft").length;
    return todoCard({
      href: `#/inbox?plan=${p.id}`,
      hue: "lilac",
      icon: "clipboard",
      kind: `ตรวจแผน · ${drafts} Ticket`,
      title: `แผน “${p.title}” ของ${projectName(p.project)}`,
      from: p.agent,
      where: p.project,
      at: p.createdAt,
    });
  }
  const r = w.todo!;
  const type = REQUEST_TYPE_LABELS[r.type];
  return todoCard({
    href: `#/inbox?todo=${r.id}`,
    hue: r.blocking ? "coral" : r.type === "decision" ? "sun" : "plain",
    icon: type.icon,
    kind: r.blocking ? `${type.label} · Agent รออยู่` : type.label,
    title: r.title,
    from: r.agent,
    where: r.ticket ?? r.project,
    at: r.createdAt,
  });
}

function todoCard(c: {
  href: string;
  hue: "coral" | "lilac" | "sun" | "plain";
  icon: string;
  kind: string;
  title: string;
  from: { name: string; kind: Agent["kind"] } | null;
  where: string | null;
  at: string;
}): string {
  const who = c.from ? avatar(c.from.kind, { size: "s", name: c.from.name }) : avatar("me", { size: "s" });
  const meta = [c.from?.name ?? "ฉันจดเอง", c.where, ago(c.at)].filter(Boolean).map((s) => esc(s!)).join(" · ");
  return `
    <a class="today-todo is-${c.hue}" href="${c.href}">
      <div class="today-kind"><wa-icon name="${esc(c.icon)}"></wa-icon>${esc(c.kind)}</div>
      <h3>${esc(c.title)}</h3>
      <div class="today-from">${who}<span>${meta}</span><span class="today-go">ตอบ <wa-icon name="arrow-right"></wa-icon></span></div>
    </a>`;
}

/* ----- Agent ตอนนี้ ----- */

const STATUS_ORDER: Record<AgentStatus, number> = { waiting: 0, working: 1, idle: 2, offline: 3 };

function renderAgents(): string {
  const all = agentList();
  const connected = all
    .filter((a) => a.status !== "offline")
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
  const link = { href: "#/agents", label: "จัดการ Agent" };
  if (!connected.length) {
    const why = all.length ? "ไม่มี Agent ออนไลน์อยู่ตอนนี้" : "ยังไม่มี Agent เชื่อมต่อ";
    return section("Agent ตอนนี้", link, `<div class="panel empty-sm muted">${why} · <a class="link" href="#/agents/connect">เชื่อมต่อ Agent</a></div>`);
  }
  const more = connected.length > 3 ? `<a class="hint" href="#/agents">และอีก ${connected.length - 3} ตัว</a>` : "";
  const refs = connected.slice(0, 3).flatMap((a) => agentTickets(a).slice(0, 1).map((t) => t.ref));
  return section(
    "Agent ตอนนี้",
    link,
    `<div class="today-agents" data-ticket-list="${esc(refs.join(" "))}">${connected.slice(0, 3).map(agentCard).join("")}</div>`,
    more,
  );
}

function agentCard(a: Agent): string {
  const ticket = agentTickets(a)[0];
  const head = `<div class="today-agent-head">${avatar(a.kind, { name: a.name })}<b>${esc(a.name)}</b><span class="spacer"></span>${agentStatusPill(a.status)}</div>`;
  if (ticket) {
    return `
      <a class="today-agent" href="${ticketHref(ticket.project, ticket.ref)}" data-open-ticket="${esc(ticket.ref)}" title="เปิด ${esc(ticket.ref)}">
        ${head}
        <div>${esc(ticket.title)} <span class="mono hint">${esc(ticket.ref)}</span></div>
        ${stepBar({ step: ticket.step, quotaStop: ticket.quotaStop, ref: ticket.ref }, { compact: true })}
      </a>`;
  }
  const what =
    a.status === "waiting"
      ? `<a class="link" href="#/inbox">รอคุณอยู่ในกองรอคุณ <wa-icon name="arrow-right"></wa-icon></a>`
      : a.task
        ? `<div>${esc(a.task)}</div>`
        : '<div class="muted">ไม่มีงานที่ทำอยู่</div>';
  const beat = a.lastHeartbeatAt ? `Heartbeat ${ago(a.lastHeartbeatAt)}` : "ยังไม่เคยส่ง heartbeat";
  return `<div class="today-agent">${head}${what}<div class="hint">${beat}</div></div>`;
}

/* ----- ระบบ ----- */

function renderSystems(): string {
  const projects = ctx.projects();
  const link = { href: "#/overview", label: "ดูทุกมุมมอง" };
  if (ctx.loadError()) {
    return section("ระบบ", link, `<div class="panel empty-sm muted">โหลดระบบไม่ได้: ${esc(ctx.loadError())}</div>`);
  }
  if (!projects.length) {
    return section(
      "ระบบ",
      link,
      `<div class="panel empty"><p class="muted">ยังไม่มีระบบบนบอร์ด</p><wa-button variant="brand" data-open-add><wa-icon slot="start" name="plus"></wa-icon>เพิ่มระบบแรก</wa-button></div>`,
    );
  }
  const focus = attentionItems().length;
  const aside = `<span class="hint">${projects.length} ระบบ${focus ? ` · ${focus} ต้องโฟกัส` : ""}</span>`;
  return section("ระบบ", link, `<div class="sys-grid">${projects.map(systemCard).join("")}</div>`, aside);
}

/* ----- เมื่อกี้ ----- */

function renderRecent(): string {
  const link = { href: "#/activity", label: "ความเคลื่อนไหวทั้งหมด" };
  if (!state.recent.length) {
    return section("เมื่อกี้", link, `<div class="panel empty-sm muted">${state.loaded ? "ยังไม่มีความเคลื่อนไหว" : "กำลังโหลด…"}</div>`);
  }
  return section("เมื่อกี้", link, `<div class="panel today-recent">${state.recent.map(recentLine).join("")}</div>`);
}

function recentLine(e: ActivityEntry): string {
  const agent = e.actor === "agent" && e.agent ? e.agent : null;
  const who = agent ? agent.name : e.actor === "git" ? "Git" : "ฉัน";
  const icon = agent ? avatar(agent.kind, { size: "s", name: agent.name }) : avatar(e.actor === "git" ? "git" : "me", { size: "s" });
  const where = e.project ? ` <span class="mono hint">${esc(e.project)}</span>` : "";
  return `<div class="today-ev">${icon}<span class="today-ev-text"><b>${esc(who)}</b> ${esc(e.text.split("\n")[0]!)}${where}</span><time datetime="${esc(e.at)}">${ago(e.at)}</time></div>`;
}
