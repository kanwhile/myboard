import type { AgentKind } from "../src/core/agent-domain.ts";
import type { Project } from "../src/core/domain.ts";
import type { Note } from "../src/core/note-domain.ts";
import type { Plan } from "../src/core/plan-domain.ts";
import { REQUEST_TYPE_LABELS, UAT, type InboxRequest, type RequestType } from "../src/core/request-domain.ts";
import { inboxError, inboxRequests, inboxSummary, onInboxRefreshed, resyncInbox } from "./inbox.ts";
import { onPlansRefreshed, pendingPlans, resyncPlans, roundLabel } from "./plans.ts";
import { liftButton } from "./notes.ts";
import type { AgentMessage } from "../src/core/messages.ts";
import { ask, avatar, hl, pageHead, pill, toast } from "./kit.ts";
import { ago, api, errorText, esc, snippet } from "./format.ts";
import { decisionReply } from "./decision.ts";

/**
 * รอคุณ as a pile of paper (spec "รอคุณ: กองกระดาษ ตอบทีละแผ่น"): one front
 * sheet that reads like a letter and is answered in its lower half, with the
 * edges of the next two showing under it.
 *
 * The order is worked out here from data the page already loads (todos from
 * inbox.ts, plans from plans.ts): todos an Agent is stopped on first, oldest
 * first, then everything else by age. "ข้ามไปก่อน" only reorders this page.
 * Every answer uses an action the todo already has; nothing new is sent.
 *
 * What the owner types is kept per sheet (`drafts`), so a re-render never loses
 * it, and the front sheet stays the front sheet while new todos arrive.
 */

export type PileContext = {
  render(): void;
  projects(): Project[];
};

type Kind = RequestType | "plan";

/** One sheet of the pile: a todo or a plan waiting for review. */
type Sheet = {
  /** `t:<todo id>` or `p:<plan id>` */
  key: string;
  kind: Kind;
  blocking: boolean;
  /** The Agent that asked; null = the owner's own todo */
  from: { name: string; kind: AgentKind } | null;
  /** Ticket ref, else the ระบบ code */
  where: string | null;
  title: string;
  body: string;
  createdAt: string;
  request?: InboxRequest;
  plan?: Plan;
};

type Draft = Record<string, string | boolean>;

const KIND: Record<Kind, { label: string; icon: string; hue: string }> = {
  secret: { label: REQUEST_TYPE_LABELS.secret.label, icon: REQUEST_TYPE_LABELS.secret.icon, hue: "coral" },
  plan: { label: "ตรวจแผน", icon: "clipboard", hue: "lilac" },
  decision: { label: REQUEST_TYPE_LABELS.decision.label, icon: REQUEST_TYPE_LABELS.decision.icon, hue: "sun" },
  login: { label: REQUEST_TYPE_LABELS.login.label, icon: REQUEST_TYPE_LABELS.login.icon, hue: "sky" },
  approve: { label: REQUEST_TYPE_LABELS.approve.label, icon: REQUEST_TYPE_LABELS.approve.icon, hue: "mint" },
  manual: { label: REQUEST_TYPE_LABELS.manual.label, icon: REQUEST_TYPE_LABELS.manual.icon, hue: "gray" },
};

const pile = {
  /** Key of the front sheet; null = the top of the pile */
  front: null as string | null,
  /** The front sheet as last drawn, to tell when it was closed elsewhere */
  shown: null as Sheet | null,
  /** Keys skipped with "ข้ามไปก่อน", in the order skipped (they go under the pile) */
  skipped: [] as string[],
  /** Sheets answered here whose close has not come back from the board yet */
  gone: new Set<string>(),
  /** Answers being typed, per sheet key ("add" = the own-todo form) */
  drafts: new Map<string, Draft>(),
  /** Error of the last send, per sheet */
  errors: new Map<string, string>(),
  /** Plans answered here today (todos come back from the board as done) */
  plansDone: [] as { title: string; note: string }[],
  /** `?todo=` / `?plan=` already applied for this hash */
  routed: "",
  /** The sheet the route asks for, until it has loaded (todos and plans load separately) */
  wanted: null as string | null,
  /** The next render animates the front sheet in */
  enter: false,
  busy: false,
};

let ctx: PileContext;

export const pileViews = [{ id: "inbox", label: "รอคุณ", render: renderPile, badge: pileBadge }];

export function initPile(context: PileContext) {
  ctx = context;
  document.addEventListener("click", onClick);
  document.addEventListener("input", onInput);
  document.addEventListener("change", onInput);
  document.addEventListener("submit", onSubmit);
  document.addEventListener("keydown", onKeydown);
  onInboxRefreshed(markClosedFront);
  onPlansRefreshed(markClosedFront);
}

/* ===== The pile ===== */

function todoSheet(r: InboxRequest): Sheet {
  return {
    key: `t:${r.id}`,
    kind: r.type,
    blocking: r.blocking,
    from: r.agent ? { name: r.agent.name, kind: r.agent.kind } : null,
    where: r.ticket ?? r.project,
    title: r.title,
    body: r.detail,
    createdAt: r.createdAt,
    request: r,
  };
}

function planSheet(p: Plan): Sheet {
  const n = p.tickets.filter((t) => t.status === "draft").length;
  return {
    key: `p:${p.id}`,
    kind: "plan",
    blocking: false,
    from: p.agent ? { name: p.agent.name, kind: p.agent.kind } : null,
    where: p.project,
    title: `ตรวจแผน "${p.title}" — ${n} Ticket`,
    body: p.note,
    createdAt: p.createdAt,
    plan: p,
  };
}

/** Every sheet still waiting, in pile order. */
function sheets(): Sheet[] {
  const all = [
    ...inboxRequests().filter((r) => r.status === "open").map(todoSheet),
    ...pendingPlans().map(planSheet),
  ];
  const live = new Set(all.map((s) => s.key));
  for (const key of pile.gone) if (!live.has(key)) pile.gone.delete(key);
  const byAge = (a: Sheet, b: Sheet) => Date.parse(a.createdAt) - Date.parse(b.createdAt);
  const waiting = all.filter((s) => !pile.gone.has(s.key));
  const order = [...waiting.filter((s) => s.blocking).sort(byAge), ...waiting.filter((s) => !s.blocking).sort(byAge)];
  const skipped = pile.skipped.filter((k) => live.has(k));
  pile.skipped = skipped;
  const rest = order.filter((s) => !skipped.includes(s.key));
  return [...rest, ...skipped.flatMap((k) => order.filter((s) => s.key === k))];
}

/** The menu count: open todos, less those just answered here. */
function pileBadge(): number {
  const goneTodos = [...pile.gone].filter((k) => k.startsWith("t:")).length;
  return Math.max(0, inboxSummary().open - goneTodos);
}

const isToday = (iso: string | null) => !!iso && new Date(iso).toDateString() === new Date().toDateString();

function doneToday() {
  const todos = inboxRequests()
    .filter((r) => r.status === "done" && isToday(r.resolvedAt))
    .sort((a, b) => Date.parse(b.resolvedAt!) - Date.parse(a.resolvedAt!));
  return { todos, count: todos.length + pile.plansDone.length };
}

/** Pick up `#/inbox?todo=<id>` (or `?plan=<id>`) once per hash. */
function applyRoute() {
  if (pile.routed === location.hash) return;
  pile.routed = location.hash;
  const q = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const key = q.get("todo") ? `t:${q.get("todo")}` : q.get("plan") ? `p:${q.get("plan")}` : null;
  pile.wanted = key;
}

/** The front sheet, and whether it was closed somewhere else while it was shown. */
function frontOf(order: Sheet[]): { sheet: Sheet | null; closed: boolean } {
  if (pile.wanted && order.some((s) => s.key === pile.wanted)) {
    pile.front = pile.wanted;
    pile.shown = null;
    pile.wanted = null;
  }
  const found = order.find((s) => s.key === pile.front);
  if (found) return { sheet: found, closed: false };
  if (pile.shown && pile.shown.key === pile.front && !pile.gone.has(pile.front)) return { sheet: pile.shown, closed: true };
  pile.front = order[0]?.key ?? null;
  return { sheet: order[0] ?? null, closed: false };
}

/* ===== Rendering ===== */

function renderPile(): string {
  applyRoute();
  const error = inboxError();
  if (error) return `<div class="panel empty"><h2>โหลดข้อมูลไม่สำเร็จ</h2><p class="muted">${esc(error)}</p></div>`;
  const order = sheets();
  const { sheet: front, closed } = frontOf(order);
  pile.shown = front;
  const enter = pile.enter;
  pile.enter = false;
  const at = front ? order.findIndex((s) => s.key === front.key) : -1;
  const behind = order.filter((s) => s.key !== front?.key);
  const next = at >= 0 ? [...order.slice(at + 1), ...order.slice(0, at)] : behind;
  const done = doneToday();
  return `
    <div class="page pile-page">
      ${head(order, done.count)}
      <div class="pile-layout">
        <div class="pile-col">
          ${progress(done.count, order.length)}
          <div class="pile">
            ${front ? next.slice(0, 2).map((s, i) => `<div class="sheet back${i + 1}" style="--k:var(--k-${KIND[s.kind].hue})" aria-hidden="true"><div class="edge"></div></div>`).reverse().join("") : ""}
            ${front ? sheetHtml(front, { closed, enter, at, total: order.length }) : emptySheet(done.count)}
          </div>
          ${front ? `<div class="pile-keys muted small"><kbd>⌘</kbd> / <kbd>Ctrl</kbd> + <kbd>Enter</kbd> ส่ง · <kbd>S</kbd> ข้ามไปก่อน · <kbd>←</kbd> <kbd>→</kbd> ดูแผ่นอื่น</div>` : ""}
        </div>
        <aside class="pile-side">
          ${sideList(order, front?.key ?? null)}
          ${sideDone(done.todos)}
          ${addForm()}
        </aside>
      </div>
    </div>`;
}

function head(order: Sheet[], answered: number): string {
  const n = order.length;
  if (!n) {
    return pageHead({
      eyebrow: "รอคุณ",
      title: answered ? `หมดกองแล้ว ${hl("mint", `วันนี้เคลียร์ ${answered} แผ่น`)}` : "หมดกองแล้ว",
      size: "m",
    });
  }
  const waiting = [...new Set(order.filter((s) => s.blocking).map((s) => s.from?.name ?? "Agent"))];
  const title = waiting.length
    ? `เหลือ ${hl("sun", `${n} แผ่น`)} — ตอบแผ่นที่มีตราประทับ แล้ว ${hl("coral", waiting.join(" และ "))} ทำต่อได้`
    : `เหลืออีก ${hl("sun", `${n} แผ่น`)} ไม่มี Agent ไหนรออยู่`;
  return pageHead({
    eyebrow: `รอคุณ · เหลือ ${n} แผ่น`,
    title,
    lede: "บอร์ดไม่รับรหัสหรือ key — ไปใส่ที่ปลายทางเอง แล้วกลับมาบอกที่แผ่นนี้",
    size: "m",
  });
}

function progress(answered: number, left: number): string {
  const total = answered + left;
  if (!total) return "";
  const segs = Array.from({ length: total }, (_, i) => `<i class="${i < answered ? "is-done" : i === answered ? "is-now" : ""}"></i>`).join("");
  return `<div class="pile-progress" role="img" aria-label="ตอบแล้ว ${answered} จาก ${total}">${segs}<span>ตอบแล้ว ${answered}/${total}</span></div>`;
}

function sheetHtml(s: Sheet, o: { closed: boolean; enter: boolean; at: number; total: number }): string {
  const k = KIND[s.kind];
  const from = s.from ? avatar(s.from.kind, { size: "s", name: s.from.name }) : avatar("me", { size: "s" });
  const corner = s.blocking
    ? `<span class="stamp">Agent รออยู่</span>`
    : `<span class="sheet-count">แผ่นที่ ${o.at + 1} จาก ${o.total}</span>`;
  const err = pile.errors.get(s.key) ?? "";
  return `
    <article class="sheet is-front${o.enter ? " is-enter" : ""}" style="--k:var(--k-${k.hue});--k-ink:var(--k-${k.hue}-ink)" data-pile-key="${esc(s.key)}" aria-label="${esc(s.title)}">
      <div class="edge"></div>
      <div class="sheet-in">
        ${o.closed ? closedBanner() : ""}
        <div class="sheet-top">
          <span class="sheet-kind"><wa-icon name="${k.icon}"></wa-icon> ${esc(k.label)}</span>
          ${s.where ? `<span>·</span><span class="mono">${esc(s.where)}</span>` : ""}
          ${o.closed ? "" : corner}
        </div>
        <div class="sheet-from">${from}<span>จาก <b>${esc(s.from?.name ?? (s.request?.source === UAT ? "บอร์ด" : "คุณ"))}</b> · ${ago(s.createdAt)}</span></div>
        <h2>${esc(s.title)}</h2>
        ${s.body ? `<div class="letter">${esc(s.body)}</div>` : ""}
        <div class="answer">
          ${answer(s)}
          <wa-callout variant="danger" size="s" class="sheet-error" ${err ? "" : "hidden"}><wa-icon slot="icon" name="triangle-exclamation"></wa-icon><span data-pile-error>${esc(err)}</span></wa-callout>
          ${actions(s, o.closed)}
        </div>
      </div>
    </article>`;
}

function closedBanner(): string {
  return `<wa-callout variant="warning" size="s" class="sheet-closed">
      <wa-icon slot="icon" name="circle-check"></wa-icon>
      <div class="sheet-closed-row"><span>เรื่องนี้ถูกปิดแล้ว (ตอบหรือปิดจากที่อื่น)</span>
      <wa-button size="s" appearance="outlined" data-pile-next>ไปแผ่นถัดไป<wa-icon slot="end" name="arrow-right"></wa-icon></wa-button></div>
    </wa-callout>`;
}

function emptySheet(answered: number): string {
  return `
    <article class="sheet is-front pile-empty" style="--k:var(--k-mint)">
      <div class="edge"></div>
      <h2>ไม่มีอะไรรอคุณแล้ว</h2>
      <p class="lede">${answered ? `วันนี้ตอบไป ${answered} แผ่น ` : ""}Agent ทำงานต่อได้หมด เรื่องใหม่จะมาวางบนกองนี้เอง</p>
      <wa-button appearance="outlined" href="#/today">กลับไปหน้าวันนี้</wa-button>
    </article>`;
}

/* ----- Answer area, per kind (spec table) ----- */

const NO_SECRET = "ห้ามใส่ค่าลับ บอร์ดไม่รับรหัสหรือ key";

function draftOf(key: string): Draft {
  let d = pile.drafts.get(key);
  if (!d) pile.drafts.set(key, (d = {}));
  return d;
}

const val = (d: Draft, f: string) => esc(String(d[f] ?? ""));

function textArea(d: Draft, field: string, label: string, placeholder: string): string {
  return `<wa-textarea size="s" rows="2" resize="auto" data-pile-field="${field}" label="${esc(label)}" hint="${NO_SECRET}" placeholder="${esc(placeholder)}" maxlength="2000" value="${val(d, field)}"></wa-textarea>`;
}

function answer(s: Sheet): string {
  const d = draftOf(s.key);
  const r = s.request;
  const w = r?.where ?? {};
  switch (s.kind) {
    case "secret":
      return `
        <div class="answer-label">ทำที่ปลายทาง</div>
        ${w.file ? `<div class="dest"><span class="mono">${esc(w.file)}</span>${fileButtons(w.file)}</div>` : ""}
        ${w.line ? snippet(w.line) : w.variable ? `<div class="dest mono">${esc(w.variable)}</div>` : ""}
        ${w.url ? linkButton(w.url, "เปิดปลายทาง") : ""}
        ${w.place ? `<div class="muted">ที่ ${esc(w.place)}</div>` : ""}
        <wa-checkbox data-pile-field="done" ${d.done ? "checked" : ""}>ใส่ค่าที่ปลายทางแล้ว</wa-checkbox>
        ${r!.agent ? messageField(d, r!.agent.name) : ""}`;
    case "decision": {
      const choice = String(d.choice ?? "");
      const opts = r!.options
        .map((o, i) => `<wa-radio value="${i}">${esc(o.label)}${o.recommended ? ` ${pill("draft", "แนะนำ")}` : ""}</wa-radio>`)
        .join("");
      return `
        <wa-radio-group class="opts" label="คำตอบของคุณ" data-pile-field="choice" value="${esc(choice)}">
          ${opts}<wa-radio value="other">อื่น ๆ</wa-radio>
        </wa-radio-group>
        <wa-input size="s" data-pile-field="other" label="อื่น ๆ: พิมพ์คำตอบเอง" placeholder="พิมพ์แล้วจะเลือก อื่น ๆ ให้" maxlength="2000" hint="${NO_SECRET}" value="${val(d, "other")}"></wa-input>
        ${textArea(d, "reason", "เหตุผล (ไม่บังคับ)", "ทำไมเลือกทางนี้ — เก็บไว้ในโน้ตการตัดสินใจ")}`;
    }
    case "login":
      return `
        <div class="answer-label">ล็อกอินที่ปลายทาง</div>
        ${w.line ? snippet(w.line) : ""}
        ${w.url ? linkButton(w.url, "เปิดหน้าล็อกอิน") : ""}
        ${w.file ? `<div class="dest"><span class="mono">${esc(w.file)}</span>${fileButtons(w.file)}</div>` : ""}
        ${w.place ? `<div class="muted">ที่ ${esc(w.place)}</div>` : ""}`;
    case "approve":
      if (r!.source === UAT) {
        // ADR-0008: ผ่าน closes the Ticket as done; ไม่ผ่าน — ขอแก้ sends it back to กำลังทำ.
        return `
        <div class="answer-label">ทดสอบบน staging ตามขั้นด้านบน</div>
        ${w.url ? linkButton(w.url, "เปิด staging") : ""}
        ${w.place ? `<div class="muted">staging: ${esc(w.place)}</div>` : ""}
        ${textArea(d, "comment", "ไม่ผ่านตรงไหน (กดไม่ผ่าน — ขอแก้ต้องใส่)", "เช่น กดตัดสต็อกแล้วจำนวนไม่ลด")}`;
      }
      return `
        <div class="answer-label">ตรวจก่อนอนุมัติ</div>
        ${w.url ? linkButton(w.url, /\/pull\//.test(w.url) ? "เปิด PR ใน GitHub" : "เปิดดู") : ""}
        ${w.place ? `<div class="muted">ที่ ${esc(w.place)}</div>` : ""}
        ${textArea(d, "comment", `ความเห็นถึง ${s.from?.name ?? "Agent"} (ไม่บังคับ — กดขอแก้ต้องใส่)`, "เช่น เพิ่ม test กรณีส่วนลดซ้อน")}`;
    case "plan": {
      const p = s.plan!;
      const list = p.tickets.filter((t) => t.status === "draft");
      return `
        <div class="answer-label">ร่าง ${list.length} Ticket · ${roundLabel(p)}</div>
        <ol class="mini-drafts">${list.map((t) => `<li><span class="mono">${esc(t.ref)}</span> ${esc(t.title)}</li>`).join("")}</ol>
        ${p.feedback ? `<div class="muted small">ความเห็นล่าสุดของคุณ: ${esc(p.feedback)}</div>` : ""}
        <wa-button size="s" appearance="plain" class="pile-open-plan" data-open-plan="${p.id}">เปิดแผนเต็มเพื่อเรียงลำดับหรือแก้<wa-icon slot="end" name="arrow-right"></wa-icon></wa-button>
        ${textArea(d, "comment", "ขอแก้อะไร (ใช้กับปุ่มส่งกลับให้แก้)", "เช่น แยกงานตรวจลายเซ็นออกเป็นอีกใบ")}`;
    }
    case "manual":
      return `
        ${w.place ? `<div class="muted">ที่ ${esc(w.place)}</div>` : ""}
        ${
          r!.checklist.length
            ? `<div class="checklist">${r!.checklist
                .map((c, i) => `<wa-checkbox size="s" data-pile-check="${i}" ${c.done ? "checked" : ""}>${esc(c.text)}</wa-checkbox>`)
                .join("")}</div>`
            : ""
        }`;
  }
}

/** "ฝากถึง Agent" on a todo: sent at once with its own button and wakes the Agent; the todo stays open. */
function messageField(d: Draft, agent: string): string {
  return `
    <div class="pile-message">
      <wa-input size="s" data-pile-field="message" label="ฝากถึง ${esc(agent)} (ไม่บังคับ)" hint="${NO_SECRET} — กดฝากแล้วบอร์ดปลุก ${esc(agent)} ให้อ่าน todo ยังเปิดอยู่" maxlength="2000" value="${val(d, "message")}"></wa-input>
      <wa-button size="s" appearance="outlined" data-pile-message>ฝาก</wa-button>
    </div>`;
}

/** ยกเลิก (an Agent's secret todo) or ลบ (the owner's own manual todo), at the far end of the actions. */
function closeButton(s: Sheet, closed: boolean): string {
  const r = s.request;
  const off = closed ? "disabled" : "";
  if (s.kind === "secret" && r?.agent) return `<wa-button size="s" appearance="plain" class="sheet-aside" data-pile-cancel ${off}>ยกเลิก todo</wa-button>`;
  if (s.kind === "manual" && r && !r.agent) return `<wa-button size="s" appearance="plain" class="sheet-aside" data-pile-delete ${off}>ลบ</wa-button>`;
  return "";
}

function actions(s: Sheet, closed: boolean): string {
  const agent = s.from?.name;
  const wake = (label: string) => (s.blocking && agent ? `${label} · ปลุก ${agent}` : label);
  const primary: Record<Kind, string> = {
    secret: wake("ส่ง"),
    decision: "ส่งคำตอบ",
    login: wake("ล็อกอินแล้ว"),
    approve: "อนุมัติ",
    plan: "อนุมัติทั้งหมดเข้าคิว",
    manual: "ทำแล้ว",
  };
  const uat = s.request?.source === UAT;
  if (uat) primary.approve = "ผ่าน";
  const secondary: Partial<Record<Kind, string>> = { approve: uat ? "ไม่ผ่าน — ขอแก้" : "ขอแก้", plan: agent ? `ส่งกลับให้ ${agent} แก้` : "ส่งกลับให้แก้" };
  const off = closed || !ready(s) ? "disabled" : "";
  const keep =
    s.kind === "decision"
      ? `<wa-checkbox size="s" class="keep-note" data-pile-field="note" ${draftOf(s.key).note === false ? "" : "checked"}>เก็บเป็นโน้ต</wa-checkbox>`
      : "";
  return `
    <div class="sheet-actions">
      <wa-button variant="brand" data-pile-send="primary" ${off}><wa-icon slot="start" name="${s.kind === "plan" ? "check" : "paper-plane"}"></wa-icon>${esc(primary[s.kind])}</wa-button>
      ${secondary[s.kind] ? `<wa-button appearance="outlined" data-pile-send="secondary" ${closed ? "disabled" : ""}>${esc(secondary[s.kind]!)}</wa-button>` : ""}
      <wa-button appearance="plain" data-pile-skip>ข้ามไปก่อน</wa-button>
      ${keep}${closeButton(s, closed)}
    </div>`;
}

/** The send button opens only when the answer is complete. */
function ready(s: Sheet): boolean {
  const d = draftOf(s.key);
  if (s.kind === "secret") return d.done === true;
  if (s.kind === "decision") {
    const other = String(d.other ?? "").trim();
    return other !== "" || (d.choice !== undefined && d.choice !== "" && d.choice !== "other");
  }
  return true;
}

function linkButton(url: string, label: string): string {
  return `<wa-button size="s" appearance="outlined" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}<wa-icon slot="end" name="arrow-up-right" label="เปิดในแท็บใหม่"></wa-icon></wa-button>`;
}

/** Copy the path; an absolute path also opens in the editor (`~` paths can only be copied). */
function fileButtons(path: string): string {
  const copy = `<wa-button size="xs" appearance="outlined" data-inbox-copy="${esc(path)}">คัดลอก path</wa-button>`;
  if (!path.startsWith("/")) return copy;
  return `${copy}<wa-button size="xs" appearance="outlined" href="vscode://file${esc(encodeURI(path))}">เปิดไฟล์</wa-button>`;
}

/* ----- Side bar ----- */

function sideList(order: Sheet[], front: string | null): string {
  // A raw <button> per row: a list row (dot, title, small caption); the kit has no list-item component.
  const rows = order
    .map(
      (s) => `
      <button type="button" class="pile-row${s.key === front ? " is-on" : ""}" style="--k:var(--k-${KIND[s.kind].hue})" data-pile-jump="${esc(s.key)}" ${s.key === front ? 'aria-current="true"' : ""}>
        <i aria-hidden="true"></i><span>${esc(s.title)}<small>${esc(KIND[s.kind].label)}${s.where ? ` · ${esc(s.where)}` : ""}${s.blocking ? " · Agent รออยู่" : ""}</small></span>
      </button>`,
    )
    .join("");
  return `<section class="pile-box"><h3>กองของคุณ · ${order.length}</h3><div class="pile-list">${rows || '<span class="muted small">ว่าง</span>'}</div></section>`;
}

function doneRow(title: string, note: string, extra = ""): string {
  return `<div class="pile-row is-answered" style="--k:var(--k-mint)"><i aria-hidden="true"></i><span><span class="pile-done-title">${esc(title)}</span><small>${esc(note)}</small></span>${extra}</div>`;
}

function todoDoneRow(r: InboxRequest): string {
  const note = [r.project ?? "", r.answer ?? "", r.resolvedAt ? ago(r.resolvedAt) : ""].filter(Boolean).join(" · ");
  return doneRow(r.title, note, r.type === "decision" ? liftButton("request", r.id) : "");
}

function sideDone(today: InboxRequest[]): string {
  const rows = [...pile.plansDone.map((p) => doneRow(p.title, p.note)), ...today.map(todoDoneRow)].join("");
  const older = inboxRequests()
    .filter((r) => r.status === "done" && !isToday(r.resolvedAt))
    .sort((a, b) => Date.parse(b.resolvedAt ?? b.createdAt) - Date.parse(a.resolvedAt ?? a.createdAt));
  return `
    <section class="pile-box">
      <h3>เสร็จวันนี้</h3>
      <div class="pile-list">${rows || '<span class="muted small">ยังไม่มี</span>'}</div>
      ${older.length ? `<details class="pile-older"><summary class="muted small">ก่อนหน้านี้ · ${older.length}</summary><div class="pile-list">${older.map(todoDoneRow).join("")}</div></details>` : ""}
    </section>`;
}

/** `<wa-option value="">` cannot be chosen, so "no ระบบ" gets a value of its own. */
const NONE = "__none";

function addForm(): string {
  const d = draftOf("add");
  const project = String(d.project ?? NONE);
  // The first render comes before initPile.
  const options = (ctx?.projects() ?? [])
    .map((p) => `<wa-option value="${esc(p.code)}">${esc(p.code)} · ${esc(p.name)}</wa-option>`)
    .join("");
  return `
    <form class="pile-box form" data-pile-key="add" data-pile-add>
      <h3>จด todo เอง</h3>
      <wa-input size="s" name="title" data-pile-field="title" label="ต้องทำอะไร" class="sr-label" required maxlength="200" placeholder="เช่น ขอ API key จาก HRIS" value="${val(d, "title")}"></wa-input>
      <wa-textarea size="s" rows="1" resize="auto" name="detail" data-pile-field="detail" label="รายละเอียด (ไม่บังคับ)" class="sr-label" maxlength="2000" placeholder="รายละเอียด (ไม่บังคับ)" value="${val(d, "detail")}"></wa-textarea>
      <div class="pile-add-row">
        <wa-select size="s" name="project" data-pile-field="project" label="ระบบ" class="sr-label grow" value="${esc(project)}"><wa-option value="${NONE}">ไม่ผูกระบบ</wa-option>${options}</wa-select>
        <wa-button size="s" type="submit" variant="brand">เพิ่มเข้ากอง</wa-button>
      </div>
    </form>`;
}

/* ===== Moving through the pile ===== */

const onInbox = () => !!document.querySelector("#mainView .pile-page");

function frontEl(): HTMLElement | null {
  return document.querySelector<HTMLElement>("#mainView .sheet.is-front[data-pile-key]");
}

/** Show `key` at the front (null = the top of the pile). */
function show(key: string | null) {
  pile.wanted = null;
  pile.front = key;
  pile.shown = null;
  pile.enter = true;
  ctx.render();
}

/** The key after `key` in pile order, wrapping round; null when it is the only one. */
function after(key: string, order = sheets()): string | null {
  const rest = order.filter((s) => s.key !== key);
  if (!rest.length) return null;
  const i = order.findIndex((s) => s.key === key);
  return (i >= 0 ? order.slice(i + 1).find((s) => s.key !== key) : undefined)?.key ?? rest[0]!.key;
}

function step(by: 1 | -1) {
  const order = sheets();
  if (order.length < 2 || !pile.front) return;
  const i = order.findIndex((s) => s.key === pile.front);
  if (i < 0) return show(order[0]!.key);
  show(order[(i + by + order.length) % order.length]!.key);
}

/** Let the front sheet fly off (sent) or drop under the pile (skipped), then draw the next one. */
function leave(how: "sent" | "skipped", then: () => void) {
  const el = frontEl();
  const instant = !el || matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (instant) return then();
  el.classList.add(`is-${how}`);
  setTimeout(then, 380);
}

function skip() {
  const s = pile.shown;
  if (!s || pile.busy) return;
  const order = sheets();
  if (!order.some((o) => o.key === s.key)) return goNext();
  const next = after(s.key, order);
  leave("skipped", () => {
    pile.skipped = [...pile.skipped.filter((k) => k !== s.key), s.key];
    show(next ?? s.key);
  });
}

/** From a sheet closed elsewhere to the next one. */
function goNext() {
  show(sheets()[0]?.key ?? null);
}

/* ===== Answering ===== */

function setError(key: string, message: string) {
  if (message) pile.errors.set(key, message);
  else pile.errors.delete(key);
  const el = frontEl();
  if (el?.dataset.pileKey !== key) return;
  const box = el.querySelector<HTMLElement>(".sheet-error");
  if (!box) return;
  box.hidden = !message;
  box.querySelector("[data-pile-error]")!.textContent = message;
}

type Sent = { agent: string | null; title: string; note: string; toast?: string };

async function sendTodo(s: Sheet, which: "primary" | "secondary"): Promise<Sent> {
  const r = s.request!;
  const d = draftOf(s.key);
  let body: Record<string, unknown> = {};
  let note = REQUEST_TYPE_LABELS[r.type].done;
  let noteReason = "";
  if (r.type === "decision") {
    const reply = decisionReply(r.options, d);
    body = reply.body;
    noteReason = reply.noteReason;
    note = reply.label;
  }
  // UAT ผ่าน is the bare answer: the board reads anything else as ขอแก้ (ADR-0008).
  if (r.type === "approve" && which === "primary" && r.source !== UAT) {
    const comment = String(d.comment ?? "").trim();
    if (comment) body = { comment };
  }
  if (r.type === "approve" && which === "secondary") {
    const changes = String(d.comment ?? "").trim();
    if (!changes) throw new Error("พิมพ์ว่าต้องแก้อะไรก่อน แล้วกดขอแก้");
    body = { changes };
    note = "ขอแก้";
  }
  // A PR review's changes are fixed by a run from the queue, not by waking the Agent.
  const prReview = r.source === "review-pr" && "changes" in body;
  const res = await api<{ request: InboxRequest; agent: { name: string } | null }>(`/api/requests/${r.id}/resolve`, { body });
  if (r.type === "decision" && d.note !== false) {
    try {
      const { note: lifted } = await api<{ note: Note }>(`/api/notes/from-request/${r.id}`, { method: "POST" });
      // `resolve` took the option alone; the reason lives in the decision note.
      if (noteReason) {
        await api(`/api/notes/${lifted.id}`, { method: "PATCH", body: { body: `${lifted.body}\n\n**เหตุผล:** ${noteReason}` } });
      }
    } catch (err) {
      toast(`เก็บเป็นโน้ตไม่สำเร็จ: ${errorText(err)}`, "warning");
    }
  }
  return {
    agent: res.agent?.name ?? null,
    title: r.title,
    note,
    toast: prReview
      ? "ส่งคำขอแก้แล้ว — กด “รันแก้ตามรีวิว” ในแท็บคิวให้ Agent แก้ต่อ"
      : r.source === UAT && "changes" in body
        ? "ส่งคำขอแก้แล้ว — Ticket กลับไปกำลังทำ กดรันให้ Agent แก้บน branch ใหม่"
        : undefined,
  };
}

async function sendPlan(s: Sheet, which: "primary" | "secondary"): Promise<Sent> {
  const p = s.plan!;
  const agent = p.agent?.name ?? null;
  if (which === "secondary") {
    const comment = String(draftOf(s.key).comment ?? "").trim();
    if (!comment) throw new Error(`พิมพ์ว่าขอแก้อะไรก่อน แล้วกด${agent ? `ส่งกลับให้ ${agent} แก้` : "ส่งกลับให้แก้"}`);
    await api(`/api/plans/${p.id}/send-back`, { body: { comment } });
    return { agent, title: p.title, note: `${p.project} · ส่งกลับให้แก้` };
  }
  await api(`/api/plans/${p.id}/approve`, { body: {} });
  return { agent: null, title: p.title, note: `${p.project} · อนุมัติเข้าคิว` };
}

async function send(which: "primary" | "secondary") {
  const s = pile.shown;
  const el = frontEl();
  if (!s || !el || pile.busy || el.dataset.pileKey !== s.key) return;
  const button = el.querySelector<HTMLElement & { disabled: boolean; loading: boolean }>(`[data-pile-send="${which}"]`);
  if (!button || button.disabled) return;
  pile.busy = true;
  button.loading = true;
  setError(s.key, "");
  try {
    const sent = s.plan ? await sendPlan(s, which) : await sendTodo(s, which);
    if (s.plan) pile.plansDone.unshift({ title: sent.title, note: sent.note });
    sentAway(s, sent);
  } catch (err) {
    pile.busy = false;
    button.loading = false;
    setError(s.key, errorText(err));
  }
}

/** The front sheet was answered here: it flies off and the next one comes up. */
function sentAway(s: Sheet, sent: Sent) {
  const next = after(s.key);
  pile.gone.add(s.key);
  pile.drafts.delete(s.key);
  pile.errors.delete(s.key);
  toast(sent.toast ?? (sent.agent ? `ส่งแล้ว · ปลุก ${sent.agent} ให้ทำต่อ` : `เสร็จแล้ว: ${sent.title}`), "success");
  leave("sent", () => {
    pile.busy = false;
    show(next);
    if (s.plan) resyncPlans();
    else resyncInbox();
  });
}

/**
 * Tick one step of a ทำแทน todo. The board closes the todo on the last tick:
 * that is an answer given here, so the sheet leaves as after ทำแล้ว.
 */
async function check(el: HTMLElement & { checked?: boolean }) {
  const s = pile.shown;
  const sheet = el.closest<HTMLElement>("[data-pile-key]");
  if (!s?.request || pile.busy || sheet?.dataset.pileKey !== s.key) return;
  const done = !!el.checked;
  // Claim the sheet before the board's live "closed" can arrive and mark it closed elsewhere.
  const last = done && [...sheet.querySelectorAll<HTMLElement & { checked: boolean }>("[data-pile-check]")].every((b) => b.checked);
  const release = () => {
    pile.busy = false;
    pile.gone.delete(s.key);
  };
  if (last) {
    pile.busy = true;
    pile.gone.add(s.key);
  }
  setError(s.key, "");
  try {
    const res = await api<{ request: InboxRequest }>(`/api/requests/${s.request.id}/checklist/${el.dataset.pileCheck}`, { body: { done } });
    if (last) release();
    if (res.request.status !== "done") return resyncInbox();
    // `sentAway` picks the next sheet after this one, so it must not be claimed any more.
    pile.busy = true;
    sentAway(s, { agent: null, title: s.title, note: REQUEST_TYPE_LABELS.manual.done });
  } catch (err) {
    if (last) release();
    el.checked = !done;
    setError(s.key, errorText(err));
  }
}

/** ฝาก on the front sheet: a message to the todo's Agent. */
async function sendMessage(button: HTMLElement & { loading?: boolean }) {
  const s = pile.shown;
  const r = s?.request;
  if (!s || !r || pile.busy) return;
  const d = draftOf(s.key);
  const text = String(d.message ?? "").trim();
  if (!text) return setError(s.key, "พิมพ์ข้อความก่อน แล้วกดฝาก");
  button.loading = true;
  setError(s.key, "");
  try {
    const { message } = await api<{ message: AgentMessage }>(`/api/requests/${r.id}/messages`, { body: { text } });
    d.message = "";
    const input = frontEl()?.querySelector<HTMLElement & { value: string }>('[data-pile-field="message"]');
    if (input) input.value = "";
    toast(`ฝากถึง ${message.agent?.name ?? "Agent"} แล้ว`, "success");
  } catch (err) {
    setError(s.key, errorText(err));
  }
  button.loading = false;
}

/** ยกเลิก todo / ลบ: ask first, then the sheet leaves the pile like a sent one. */
async function closeFront(how: "cancel" | "delete") {
  const s = pile.shown;
  const r = s?.request;
  if (!s || !r || pile.busy) return;
  const agent = r.agent?.name ?? "Agent";
  const ok =
    how === "cancel"
      ? await ask(`ยกเลิก todo "${r.title}"? บอร์ดจะบอก ${agent} ว่าไม่ต้องรอเรื่องนี้แล้ว`, { confirmLabel: "ยกเลิก todo", danger: true })
      : await ask(`ลบ todo "${r.title}"?`, { confirmLabel: "ลบ", danger: true });
  if (ok === null || pile.shown?.key !== s.key) return;
  pile.busy = true;
  setError(s.key, "");
  try {
    if (how === "cancel") await api(`/api/requests/${r.id}/cancel`, { body: {} });
    else await api(`/api/requests/${r.id}`, { method: "DELETE" });
  } catch (err) {
    pile.busy = false;
    return setError(s.key, errorText(err));
  }
  const next = after(s.key);
  pile.gone.add(s.key);
  pile.drafts.delete(s.key);
  pile.errors.delete(s.key);
  toast(how === "cancel" ? `ยกเลิกแล้ว · ${agent} ทำต่อโดยไม่รอเรื่องนี้` : `ลบแล้ว: ${r.title}`, "success");
  leave("sent", () => {
    pile.busy = false;
    show(next);
    resyncInbox();
  });
}

/** A todo or plan the front sheet shows was closed elsewhere: say so now, even while the owner types. */
function markClosedFront() {
  const el = frontEl();
  const key = el?.dataset.pileKey;
  if (!el || !key || pile.gone.has(key) || el.querySelector(".sheet-closed")) return;
  if (sheets().some((s) => s.key === key)) return;
  el.querySelector(".sheet-in")?.insertAdjacentHTML("afterbegin", closedBanner());
  el.querySelectorAll<HTMLElement & { disabled: boolean }>("[data-pile-send]").forEach((b) => (b.disabled = true));
  el.querySelector(".stamp, .sheet-count")?.remove();
}

/* ===== Events ===== */

function onClick(e: MouseEvent) {
  const el = (e.target as HTMLElement).closest<HTMLElement & { disabled?: boolean }>(
    "[data-pile-send],[data-pile-skip],[data-pile-jump],[data-pile-next],[data-pile-message],[data-pile-cancel],[data-pile-delete]",
  );
  if (!el || el.disabled || !onInbox()) return;
  const d = el.dataset;
  if (d.pileMessage !== undefined) return void sendMessage(el);
  if (d.pileCancel !== undefined) return void closeFront("cancel");
  if (d.pileDelete !== undefined) return void closeFront("delete");
  if (d.pileSend) return void send(d.pileSend === "secondary" ? "secondary" : "primary");
  if (d.pileSkip !== undefined) return skip();
  if (d.pileNext !== undefined) return goNext();
  if (d.pileJump) return show(d.pileJump);
}

/** Keep what is typed, and open the send button once the answer is complete. */
function onInput(e: Event) {
  const el = e.target as HTMLElement & { value?: string; checked?: boolean };
  if (e.type === "change" && el.dataset?.pileCheck !== undefined && onInbox()) return void check(el);
  const field = el.dataset?.pileField;
  const key = el.closest<HTMLElement>("[data-pile-key]")?.dataset.pileKey;
  if (!field || !key) return;
  const d = draftOf(key);
  d[field] = el.localName === "wa-checkbox" ? !!el.checked : String(el.value ?? "");
  const s = pile.shown;
  if (!s || s.key !== key) return;
  if (field === "other" && String(d.other).trim() && d.choice !== "other") {
    d.choice = "other";
    const group = el.closest(".answer")?.querySelector<HTMLElement & { value: string }>("wa-radio-group");
    if (group) group.value = "other";
  }
  const button = frontEl()?.querySelector<HTMLElement & { disabled: boolean }>('[data-pile-send="primary"]');
  if (button && !frontEl()?.querySelector(".sheet-closed")) button.disabled = !ready(s);
}

async function onSubmit(e: SubmitEvent) {
  const form = (e.target as HTMLElement).closest<HTMLFormElement>("[data-pile-add]");
  if (!form) return;
  e.preventDefault();
  if (!form.reportValidity()) return;
  const d = draftOf("add");
  const title = String(d.title ?? "").trim();
  if (!title) return;
  const project = String(d.project ?? NONE);
  try {
    await api("/api/requests", {
      body: { title, detail: String(d.detail ?? "").trim(), project: project !== NONE ? project : undefined },
    });
    pile.drafts.delete("add");
    toast("เพิ่ม todo เข้ากองแล้ว", "success");
  } catch (err) {
    toast(errorText(err), "danger");
  }
  resyncInbox();
}

function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el?.closest?.("input, textarea, select, wa-input, wa-textarea, wa-select, wa-radio-group, [contenteditable=''], [contenteditable='true']");
}

function overlayOpen(): boolean {
  return [...document.querySelectorAll<HTMLElement & { open?: boolean }>("wa-dialog, wa-drawer, wa-lightbox")].some((el) => el.open);
}

/** ⌘/Ctrl+Enter sends (also while typing); S skips and ← → look through the pile (not while typing). */
function onKeydown(e: KeyboardEvent) {
  if (!onInbox() || overlayOpen()) return;
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
    if (!frontEl()?.contains(document.activeElement) && typing(e.target)) return;
    e.preventDefault();
    return void send("primary");
  }
  if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
  if (e.key === "s" || e.key === "S") {
    e.preventDefault();
    return skip();
  }
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    e.preventDefault();
    step(e.key === "ArrowRight" ? 1 : -1);
  }
}
