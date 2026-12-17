import type { PublishedChange } from "../src/core/changes.ts";
import type { Project } from "../src/core/domain.ts";
import type { InboxRequest } from "../src/core/request-domain.ts";
import { api, latestOnly } from "./format.ts";

/**
 * The data behind รอคุณ (the pile in pile.ts) and ต้องโฟกัส: todos, their
 * summary and the attention list, plus the pile's copy and checklist
 * handlers. Talks only to the REST adapter. There is no input for a secret anywhere.
 */

export type InboxContext = {
  render(): void;
  /** Re-render for a pushed change; waits while the owner is typing. */
  liveRender(): void;
  toast(message: string): void;
  projects(): Project[];
};

type Summary = { open: number; blocking: number; byProject: Record<string, { open: number; blocking: number }> };
type AttentionItem = Project & { reasons: string[]; quotaStopped: string[] };

const state = {
  requests: [] as InboxRequest[],
  summary: { open: 0, blocking: 0, byProject: {} } as Summary,
  attention: [] as AttentionItem[],
  error: "",
};

let ctx: InboxContext;

/* The รอคุณ page itself is the pile in pile.ts; it reads these. */
export const inboxRequests = () => state.requests;
export const inboxError = () => state.error;

/** Run after every refetch (the pile checks whether its front sheet was closed elsewhere). */
const refreshed: (() => void)[] = [];
export function onInboxRefreshed(fn: () => void) {
  refreshed.push(fn);
}

/* ต้องโฟกัส (attention.ts) and the ระบบ card (system-card.ts) read these. */
export const attentionItems = () => state.attention;
export const inboxSummary = () => state.summary;
/** Open todos of a ระบบ, oldest first. */
export function openTodos(code: string): InboxRequest[] {
  return state.requests
    .filter((r) => r.status === "open" && r.project === code)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}


/* ===== Data ===== */


const beginRefresh = latestOnly();

async function refresh(live = false) {
  const newest = beginRefresh();
  try {
    const [summary, { requests }, { projects }] = await Promise.all([
      api<Summary>("/api/requests/summary"),
      api<{ requests: InboxRequest[] }>("/api/requests"),
      api<{ projects: AttentionItem[] }>("/api/attention"),
    ]);
    if (!newest()) return;
    state.summary = summary;
    state.requests = requests;
    state.attention = projects;
    state.error = "";
  } catch (err) {
    if (!newest()) return;
    state.error = err instanceof Error ? err.message : String(err);
  }
  for (const fn of refreshed) fn();
  if (live) ctx.liveRender();
  else ctx.render();
}

export function initInbox(context: InboxContext) {
  ctx = context;
  document.addEventListener("click", onClick);
  document.addEventListener("change", onChange);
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

/* ===== Actions ===== */

async function act(path: string, body: unknown) {
  try {
    const res = await api<{ request: InboxRequest; agent: { name: string } | null }>(path, { body });
    if (res.request.status === "done") {
      ctx.toast(res.agent ? `แจ้ง ${res.agent.name} แล้ว — ทำงานต่อได้` : `เสร็จแล้ว: ${res.request.title}`);
    }
  } catch (err) {
    ctx.toast(err instanceof Error ? err.message : String(err));
  }
  await refresh();
}

/** The pile's "คัดลอก path" buttons (pile.ts). */
function onClick(e: MouseEvent) {
  const el = (e.target as HTMLElement).closest<HTMLElement>("[data-inbox-copy]");
  if (!el) return;
  const text = el.dataset.inboxCopy ?? "";
  navigator.clipboard?.writeText(text).then(() => ctx.toast(`คัดลอก ${text} แล้ว`));
}

/** The pile's checklist on a manual todo (pile.ts). */
function onChange(e: Event) {
  const el = e.target as HTMLInputElement;
  const key = el.dataset?.inboxCheck;
  if (!key) return;
  const [id, i] = key.split(":");
  act(`/api/requests/${id}/checklist/${i}`, { done: el.checked });
}
