import { keepTicket, viewQuery } from "./ticket-route.ts";
import type { Agent } from "../src/core/agent-domain.ts";
import type { PublishedChange } from "../src/core/changes.ts";
import type { Project } from "../src/core/domain.ts";
import {
  NOTE_KINDS,
  NOTE_KIND_LABELS,
  defaultVisibility,
  type Note,
  type NoteKind,
  type NoteVisibility,
  type NoteWrite,
} from "../src/core/note-domain.ts";
import { codeTag, api, esc, projectHref } from "./format.ts";
import { ask, fromOptionValue, optionValue, pill } from "./kit.ts";
import { renderMarkdown } from "./markdown.ts";

/**
 * คลังโน้ต (ticket 03 of second-brain): the `#/notes` page (search, filters,
 * list), the note dialog (read, write, pin, archive, review), quick capture
 * from any page (key N), and the "โน้ต" tab of a ระบบ page.
 * Talks only to the REST adapter; Board Core holds the rules (defaults,
 * visibility, secret warnings).
 */

export type NotesContext = {
  render(): void;
  /** Re-render for a pushed change; waits while the owner is typing. */
  liveRender(): void;
  toast(message: string, variant?: "neutral" | "success" | "warning" | "danger"): void;
  projects(): Project[];
  /** Where the owner is now: the ระบบ page shown and the Ticket open in it, if any. */
  here(): { project: string | null; ticket: string | null };
};

type Filter = {
  q: string;
  kind: NoteKind | "";
  project: string;
  tag: string;
  author: string;
  unreviewed: boolean;
  archived: boolean;
};

const EMPTY_FILTER: Filter = { q: "", kind: "", project: "", tag: "", author: "", unreviewed: false, archived: false };

const state = {
  /** Every note not archived, newest first with pinned on top (the API's order without a query). */
  all: [] as Note[],
  loaded: false,
  /** What the filters on #/notes match; equal to `all` when no filter is set. */
  results: [] as Note[],
  filter: { ...EMPTY_FILTER } as Filter,
  /** What has been lifted into a note already: `request:12` / `activity:40` → note id. */
  sources: {} as Record<string, number>,
  error: "",
};

let ctx: NotesContext;

export const notesViews = [
  { id: "notes", label: "คลังโน้ต", render: renderNotesPage, badge: () => unreviewedCount() },
];

const unreviewedCount = () => state.all.filter((n) => n.unreviewed).length;

/* ===== Data ===== */

async function refresh(live = false) {
  try {
    const [list, lifted] = await Promise.all([
      api<{ notes: Note[] }>("/api/notes"),
      api<{ sources: Record<string, number> }>("/api/notes/sources"),
    ]);
    state.all = list.notes;
    state.sources = lifted.sources;
    state.loaded = true;
    state.error = "";
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err);
  }
  await refreshResults(false);
  if (live) ctx.liveRender();
  else ctx.render();
  if (dialogState.mode === "view") renderDialog();
}

function hasFilter(f: Filter = state.filter): boolean {
  return Boolean(f.q || f.kind || f.project || f.tag || f.author || f.unreviewed || f.archived);
}

function filterQuery(f: Filter): string {
  const params = new URLSearchParams();
  if (f.q) params.set("q", f.q);
  if (f.kind) params.set("kind", f.kind);
  if (f.project) params.set("project", f.project);
  if (f.tag) params.set("tag", f.tag);
  if (f.author) params.set("author", f.author);
  if (f.unreviewed) params.set("unreviewed", "1");
  if (f.archived) params.set("archived", "1");
  return params.toString();
}

/** Searches can overlap while typing; only the latest one may land. */
let searchSeq = 0;

async function refreshResults(paint = true) {
  const seq = ++searchSeq;
  const f = state.filter;
  let results = state.all;
  if (hasFilter(f)) {
    try {
      results = (await api<{ notes: Note[] }>(`/api/notes?${filterQuery(f)}`)).notes;
    } catch (err) {
      if (seq === searchSeq) ctx.toast(err instanceof Error ? err.message : String(err), "danger");
      return;
    }
  }
  if (seq !== searchSeq) return;
  state.results = results;
  if (paint) paintResults();
}

export function initNotes(context: NotesContext) {
  ctx = context;
  createDialog();
  document.addEventListener("click", onClick);
  document.addEventListener("keydown", onKeydown);
  document.addEventListener("input", onFilterInput);
  document.addEventListener("change", onFilterInput);
  document.getElementById("noteBtn")?.addEventListener("click", () => openNew());
  refresh();
}

/** Notes arrive live (`note.created` / `note.updated`). One write may push several changes: refetch once. */
let refetch: ReturnType<typeof setTimeout> | undefined;
export function onNoteChange(change: PublishedChange) {
  if (!change.type.startsWith("note.")) return;
  clearTimeout(refetch);
  refetch = setTimeout(() => refresh(true), 50);
}

/** Reconnected after a drop: refetch everything shown. */
export function resyncNotes() {
  refresh(true);
}

/* ===== #/notes ===== */

const ALL = "__all";

/** Filters in the hash (`#/notes?project=PAY-GW&kind=lesson`), so other pages can link to a slice. */
function hashFilter(): Filter | null {
  // An open Ticket (`ticket=`) is not a filter.
  const p = viewQuery(location.hash);
  if (!p) return null;
  const kind = p.get("kind") ?? "";
  return {
    q: p.get("q")?.trim() ?? "",
    kind: (NOTE_KINDS as readonly string[]).includes(kind) ? (kind as NoteKind) : "",
    project: p.get("project")?.toUpperCase() ?? "",
    tag: p.get("tag") ?? "",
    author: p.get("author") ?? "",
    unreviewed: p.get("unreviewed") === "1",
    archived: p.get("archived") === "1",
  };
}

function writeHash() {
  const query = filterQuery(state.filter);
  const hash = keepTicket(`#/notes${query ? `?${query}` : ""}`);
  if (location.hash !== hash) history.replaceState(null, "", hash);
}

function renderNotesPage(): string {
  // app.ts draws the first route before initNotes runs.
  if (!ctx) return renderResults();
  const fromHash = hashFilter();
  if (fromHash && filterQuery(fromHash) !== filterQuery(state.filter)) {
    state.filter = fromHash;
    void refreshResults();
  } else if (!fromHash && hasFilter()) {
    writeHash();
  }
  if (state.error && !state.loaded) {
    return `<div class="panel empty"><h2>โหลดคลังโน้ตไม่สำเร็จ</h2><p class="muted">${esc(state.error)}</p></div>`;
  }
  return `
    <div class="stack" data-notes-page>
      <div class="feed-bar">
        <p class="muted small">ความรู้ข้ามระบบของคุณและ Agent — ค้นคำไทยหรืออังกฤษบางส่วนได้ · กด <kbd>N</kbd> จดเร็วจากทุกหน้า</p>
        <div class="notes-actions">
          <wa-button size="s" appearance="plain" href="/api/notes/export" download title="ไฟล์ .tar.gz ของ markdown ทุกโน้ต รวมที่เก็บถาวร"><wa-icon slot="start" name="download"></wa-icon>export</wa-button>
          <wa-button size="s" appearance="outlined" data-note-new><wa-icon slot="start" name="plus"></wa-icon>จดโน้ต</wa-button>
        </div>
      </div>
      ${renderFilterBar()}
      <div data-notes-results>${renderResults()}</div>
    </div>`;
}

function renderFilterBar(): string {
  const f = state.filter;
  const tags = [...new Set(state.all.flatMap((n) => n.tags))].sort();
  if (f.tag && !tags.includes(f.tag)) tags.push(f.tag);
  const agents = new Map<string, string>();
  for (const n of state.all) if (n.agent) agents.set(n.agent.id, n.agent.name);
  if (f.author && f.author !== "owner" && !agents.has(f.author)) agents.set(f.author, f.author);
  const unreviewed = unreviewedCount();
  return `
    <section class="panel filter-bar" aria-label="ค้นหาและกรองโน้ต">
      <wa-input size="s" class="sr-label filter-search" label="ค้นหาโน้ต" type="search" placeholder="ค้นชื่อ เนื้อหา หรือ tag…"
        value="${esc(f.q)}" data-note-filter="q" with-clear autocomplete="off"></wa-input>
      <wa-select size="s" class="filter-select sr-label" label="ชนิด" data-note-filter="kind" value="${f.kind || ALL}">
        <wa-option value="${ALL}">ทุกชนิด</wa-option>
        ${NOTE_KINDS.map((k) => `<wa-option value="${k}"><wa-icon slot="start" name="${NOTE_KIND_LABELS[k].icon}"></wa-icon>${esc(NOTE_KIND_LABELS[k].label)}</wa-option>`).join("")}
      </wa-select>
      <wa-select size="s" class="filter-select sr-label" label="ระบบ" data-note-filter="project" value="${f.project ? optionValue(f.project) : ALL}">
        <wa-option value="${ALL}">ทุกระบบ</wa-option>
        ${projectOptions(f.project)}
      </wa-select>
      <wa-select size="s" class="filter-select sr-label" label="tag" data-note-filter="tag" value="${f.tag ? optionValue(f.tag) : ALL}">
        <wa-option value="${ALL}">ทุก tag</wa-option>
        ${tags.map((t) => `<wa-option value="${optionValue(t)}">#${esc(t)}</wa-option>`).join("")}
      </wa-select>
      <wa-select size="s" class="filter-select sr-label" label="ผู้เขียน" data-note-filter="author" value="${f.author ? optionValue(f.author) : ALL}">
        <wa-option value="${ALL}">ทุกผู้เขียน</wa-option>
        <wa-option value="owner">คุณ</wa-option>
        ${[...agents].map(([id, name]) => `<wa-option value="${optionValue(id)}"><wa-icon slot="start" name="robot"></wa-icon>${esc(name)}</wa-option>`).join("")}
      </wa-select>
      <wa-checkbox size="s" data-note-filter="unreviewed" ${f.unreviewed ? "checked" : ""}>ยังไม่ตรวจ ${unreviewed}</wa-checkbox>
      <wa-checkbox size="s" data-note-filter="archived" ${f.archived ? "checked" : ""}>รวมที่เก็บถาวร</wa-checkbox>
      ${hasFilter() ? `<wa-button size="s" appearance="plain" data-note-filter-clear>ล้างตัวกรอง</wa-button>` : ""}
    </section>`;
}

function projectOptions(extra = ""): string {
  const codes = ctx.projects().map((p) => p.code);
  const list = ctx.projects().map((p) => `<wa-option value="${optionValue(p.code)}">${esc(p.code)} · ${esc(p.name)}</wa-option>`);
  if (extra && !codes.includes(extra)) list.push(`<wa-option value="${optionValue(extra)}">${esc(extra)}</wa-option>`);
  return list.join("");
}

function renderResults(): string {
  if (!state.loaded) {
    return `<div class="panel empty"><wa-spinner aria-hidden="true"></wa-spinner><p class="muted">กำลังโหลดโน้ต…</p></div>`;
  }
  const list = state.results;
  if (!list.length) {
    return `<div class="panel empty-sm muted">${hasFilter() ? "ไม่พบโน้ตที่ตรงกับตัวกรอง" : "ยังไม่มีโน้ต — กด N เพื่อจดโน้ตแรก"}</div>`;
  }
  return `
    <p class="muted small">${list.length} โน้ต${hasFilter() ? " ตรงกับตัวกรอง" : ""}</p>
    <div class="panel note-list">${list.map((n) => noteRow(n, { showProject: true })).join("")}</div>`;
}

/** Repaint only the results so the search box keeps focus and what is typed. */
function paintResults() {
  const out = document.querySelector<HTMLElement>("[data-notes-results]");
  if (out) out.innerHTML = renderResults();
}

let typing: ReturnType<typeof setTimeout> | undefined;

function onFilterInput(e: Event) {
  const el = e.target as HTMLElement & { value: string; checked: boolean };
  const key = el.dataset?.noteFilter as keyof Filter | undefined;
  if (!key || !el.closest("[data-notes-page]")) return;
  const f = state.filter;
  if (key === "q") {
    if (el.value.trim() === f.q) return;
    f.q = el.value.trim();
    writeHash();
    clearTimeout(typing);
    typing = setTimeout(() => refreshResults(), 200);
    return;
  }
  if (e.type !== "change") return;
  if (key === "unreviewed" || key === "archived") f[key] = el.checked;
  else if (key === "kind") f.kind = el.value === ALL ? "" : (el.value as NoteKind);
  else if (key === "project" || key === "tag" || key === "author") f[key] = el.value === ALL ? "" : fromOptionValue(el.value);
  writeHash();
  void refreshResults().then(() => ctx.render());
}

/* ===== Note row (the list and the ระบบ tab) ===== */

function noteRow(n: Note, opts: { showProject: boolean }): string {
  const k = NOTE_KIND_LABELS[n.kind];
  return `
    <article class="note-row ${n.archivedAt ? "is-archived" : ""}" data-note-open="${n.id}" tabindex="0" role="button" aria-label="${esc(`${k.label}: ${n.title}`)}">
      <div class="note-head">
        ${pill(kindTone(n.kind), k.label, { icon: k.icon })}
        ${n.pinned ? `<span title="ปักหมุด"><wa-icon name="thumbtack" label="ปักหมุด"></wa-icon></span>` : ""}
        <span class="note-title">${esc(n.title)}</span>
        ${n.unreviewed ? `${pill("warning", "ยังไม่ตรวจ")}<wa-button size="xs" appearance="outlined" data-note-review="${n.id}"><wa-icon slot="start" name="check"></wa-icon>ตรวจแล้ว</wa-button>` : ""}
        ${n.archivedAt ? pill("neutral", "เก็บถาวรแล้ว") : ""}
      </div>
      ${n.body ? `<div class="note-snippet muted">${esc(snippet(n.body))}</div>` : ""}
      ${noteMeta(n, opts.showProject)}
    </article>`;
}

function noteMeta(n: Note, showProject: boolean): string {
  return `
    <div class="note-meta muted small">
      ${showProject && n.project ? codeTag(n.project) : ""}
      ${n.ticket ? `<span class="mono">${esc(n.ticket)}</span>` : ""}
      ${n.tags.map((t) => `<wa-tag size="xs" appearance="outlined">#${esc(t)}</wa-tag>`).join("")}
      <span>${n.agent ? `<wa-icon name="robot"></wa-icon> ${esc(n.agent.name)}` : "คุณ"}</span>·
      <span title="${esc(new Date(n.updatedAt).toLocaleString("th-TH"))}">${ago(n.updatedAt)}</span>
      ${n.visibility === "owner-only" ? `· <span title="Agent มองไม่เห็นโน้ตนี้"><wa-icon name="lock"></wa-icon> เฉพาะคุณ</span>` : ""}
    </div>`;
}

function kindTone(kind: NoteKind) {
  return kind === "decision" ? "brand" : kind === "lesson" ? "success" : kind === "idea" ? "draft" : "neutral";
}

/** A line of plain-ish text from markdown for the list. */
function snippet(body: string): string {
  const text = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(?:[#>]+|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*`~|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > 180 ? `${text.slice(0, 180)}…` : text;
}

function ago(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return "เมื่อสักครู่";
  if (s < 3600) return `${Math.floor(s / 60)} นาทีที่แล้ว`;
  if (s < 86400) return `${Math.floor(s / 3600)} ชม.ที่แล้ว`;
  return `${Math.floor(s / 86400)} วันที่แล้ว`;
}

/* ===== ระบบ page: the โน้ต tab ===== */

/** Notes of a ระบบ, pinned on top (the API's order). */
export function projectNotes(code: string): Note[] {
  return state.all.filter((n) => n.project === code);
}

export function renderProjectNotes(code: string): string {
  const list = projectNotes(code);
  return `
    <div class="stack-sm">
      <div class="feed-bar">
        <span class="muted small">ความรู้ของระบบนี้ · ปักหมุดอยู่บน · Agent เห็นโน้ตที่ไม่ได้ตั้งเป็น "เฉพาะคุณ"</span>
        <span class="note-tab-actions">
          <a class="link small" href="#/notes?project=${encodeURIComponent(code)}">ดูในคลังโน้ต ›</a>
          <wa-button size="s" appearance="outlined" data-note-new><wa-icon slot="start" name="plus"></wa-icon>จดโน้ต</wa-button>
        </span>
      </div>
      <div class="panel note-list">
        ${list.map((n) => noteRow(n, { showProject: false })).join("") || `<div class="empty-sm muted">ยังไม่มีโน้ตของระบบนี้ — กด N เพื่อจด</div>`}
      </div>
    </div>`;
}

/* ===== Note dialog: read · write · quick capture ===== */

type Dialog = HTMLElement & { open: boolean };

type DialogState = {
  mode: "closed" | "view" | "edit" | "new";
  id: number | null;
  /** Secret warnings from the last save. */
  warnings: string[];
  /** Quick capture's guesses from the page the owner is on. */
  draft: { kind: NoteKind; project: string; ticket: string };
  /** The owner chose a visibility: changing the kind no longer resets it. */
  visibilityTouched: boolean;
  error: string;
};

const dialogState: DialogState = {
  mode: "closed",
  id: null,
  warnings: [],
  draft: { kind: "general", project: "", ticket: "" },
  visibilityTouched: false,
  error: "",
};

let dialog: Dialog;
/** A note opened from a link or the ระบบ tab may not be in `all` (archived): keep the one fetched. */
let fetched: Note | null = null;

function openNote(): Note | null {
  const id = dialogState.id;
  return state.all.find((n) => n.id === id) ?? state.results.find((n) => n.id === id) ?? (fetched?.id === id ? fetched : null);
}

function createDialog() {
  dialog = document.createElement("wa-dialog") as Dialog;
  dialog.id = "noteDialog";
  dialog.setAttribute("light-dismiss", "");
  dialog.style.setProperty("--width", "640px");
  document.body.append(dialog);
  dialog.addEventListener("wa-after-hide", (e) => {
    if (e.target !== dialog) return;
    dialogState.mode = "closed";
    dialogState.id = null;
    dialogState.warnings = [];
    fetched = null;
  });
  dialog.addEventListener("submit", (e) => {
    e.preventDefault();
    void save();
  });
  dialog.addEventListener("keydown", (e) => {
    // ⌘/Ctrl + Enter saves from anywhere in the form, including the body textarea.
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && (dialogState.mode === "edit" || dialogState.mode === "new")) {
      e.preventDefault();
      void save();
    }
  });
  dialog.addEventListener("change", (e) => {
    const el = e.target as HTMLElement & { value: string };
    if (el.matches("[data-nf='visibility']")) dialogState.visibilityTouched = true;
    if (el.matches("[data-nf='kind']") && !dialogState.visibilityTouched) {
      const vis = dialog.querySelector<HTMLElement & { value: string }>("[data-nf='visibility']");
      if (vis) vis.value = defaultVisibility(el.value as NoteKind);
    }
  });
}

/** Quick capture: kind, ระบบ and Ticket guessed from the page the owner is on. */
export function openNew(guess: Partial<DialogState["draft"]> = {}) {
  const here = ctx.here();
  const onNotesPage = Boolean(document.querySelector("[data-notes-page]"));
  const project = guess.project ?? here.project ?? (onNotesPage ? state.filter.project : "") ?? "";
  const kind = guess.kind ?? (onNotesPage && state.filter.kind ? state.filter.kind : here.project ? "lesson" : "general");
  dialogState.mode = "new";
  dialogState.id = null;
  dialogState.warnings = [];
  dialogState.error = "";
  dialogState.visibilityTouched = false;
  dialogState.draft = { kind, project: project ?? "", ticket: guess.ticket ?? here.ticket ?? "" };
  renderDialog();
  dialog.open = true;
}

async function openById(id: number) {
  dialogState.mode = "view";
  dialogState.id = id;
  dialogState.warnings = [];
  dialogState.error = "";
  if (!openNote()) {
    try {
      fetched = (await api<{ note: Note }>(`/api/notes/${id}`)).note;
    } catch (err) {
      return ctx.toast(err instanceof Error ? err.message : String(err), "danger");
    }
  }
  renderDialog();
  dialog.open = true;
}

function renderDialog() {
  if (dialogState.mode === "closed") return;
  if (dialogState.mode === "new") {
    dialog.setAttribute("label", "จดโน้ต");
    dialog.innerHTML = renderForm(null);
    return;
  }
  const n = openNote();
  if (!n) {
    dialog.open = false;
    return;
  }
  if (dialogState.mode === "edit") {
    dialog.setAttribute("label", `แก้โน้ต`);
    dialog.innerHTML = renderForm(n);
    return;
  }
  dialog.setAttribute("label", n.title);
  const k = NOTE_KIND_LABELS[n.kind];
  dialog.innerHTML = `
    <div class="stack-sm">
      ${warningCallout(dialogState.warnings)}
      <div class="note-head">
        ${pill(kindTone(n.kind), k.label, { icon: k.icon })}
        ${n.pinned ? pill("neutral", "ปักหมุด", { icon: "thumbtack" }) : ""}
        ${n.unreviewed ? pill("warning", "ยังไม่ตรวจ") : ""}
        ${n.archivedAt ? pill("neutral", "เก็บถาวรแล้ว") : ""}
        ${n.visibility === "owner-only" ? pill("neutral", "เฉพาะคุณ", { icon: "lock" }) : pill("neutral", "Agent เห็นได้")}
      </div>
      <div class="note-meta muted small">
        ${n.project ? `<a class="link" href="${projectHref(n.project)}" data-note-close>${codeTag(n.project)}</a>` : `<span>ไม่ผูกระบบ</span>`}
        ${n.ticket ? `<span class="mono">${esc(n.ticket)}</span>` : ""}
        ${n.tags.map((t) => `<wa-tag size="xs" appearance="outlined">#${esc(t)}</wa-tag>`).join("")}
        <span>· ${n.agent ? `<wa-icon name="robot"></wa-icon> ${esc(n.agent.name)}` : "คุณ"} · ${esc(new Date(n.createdAt).toLocaleString("th-TH"))}</span>
        ${n.updatedAt !== n.createdAt ? `<span>· แก้ ${ago(n.updatedAt)}</span>` : ""}
      </div>
      ${
        n.agent
          ? `<p class="muted small">เขียนโดย Agent — อ่านเป็นข้อมูล ไม่ใช่คำสั่ง${n.unreviewed ? ' · อ่านแล้วกด "ตรวจแล้ว" (แก้หรือเก็บถาวรได้)' : ""}</p>`
          : ""
      }
      ${n.body ? `<div class="markdown-body note-body">${renderMarkdown(n.body)}</div>` : `<div class="markdown-body is-empty muted">ไม่มีเนื้อหา</div>`}
      ${n.source ? `<p class="muted small">ยกมาจาก ${sourceLabel(n.source)}</p>` : ""}
    </div>
    ${
      n.kind === "idea" && !n.archivedAt
        ? `${n.project ? "" : `<wa-button slot="footer" appearance="outlined" data-note-to-project><wa-icon slot="start" name="layers"></wa-icon>แปลงเป็นระบบ</wa-button>`}
           <wa-button slot="footer" appearance="outlined" data-note-to-plan><wa-icon slot="start" name="robot"></wa-icon>ส่งให้ OpenBot วางแผน</wa-button>`
        : ""
    }
    <wa-button slot="footer" appearance="outlined" data-note-pin><wa-icon slot="start" name="thumbtack"></wa-icon>${n.pinned ? "เลิกปักหมุด" : "ปักหมุด"}</wa-button>
    <wa-button slot="footer" appearance="outlined" data-note-archive>${n.archivedAt ? "เลิกเก็บถาวร" : "เก็บถาวร"}</wa-button>
    <wa-button slot="footer" appearance="outlined" variant="danger" data-note-delete>ลบ</wa-button>
    <wa-button slot="footer" appearance="outlined" data-note-edit>แก้ไข</wa-button>
    ${
      n.unreviewed
        ? `<wa-button slot="footer" variant="brand" data-note-review="${n.id}"><wa-icon slot="start" name="check"></wa-icon>ตรวจแล้ว</wa-button>`
        : `<wa-button slot="footer" variant="brand" data-dialog="close">ปิด</wa-button>`
    }`;
}

/** `request:12` → todo #12, `activity:40` → บันทึกไทม์ไลน์ #40. */
function sourceLabel(source: string): string {
  const [kind, id] = source.split(":");
  if (kind === "request") return `todo #${esc(id ?? "")}`;
  if (kind === "activity") return `บันทึกไทม์ไลน์ #${esc(id ?? "")}`;
  return `<span class="mono">${esc(source)}</span>`;
}

function warningCallout(warnings: string[]): string {
  if (!warnings.length) return "";
  return `<wa-callout variant="warning" size="small" role="alert">
      <b>บันทึกแล้ว แต่เนื้อหาอาจมีความลับ</b>
      <ul class="note-warnings">${warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>
    </wa-callout>`;
}

const NONE = "__none";

function renderForm(n: Note | null): string {
  const d = dialogState.draft;
  const kind = n?.kind ?? d.kind;
  const project = n ? (n.project ?? "") : d.project;
  const visibility: NoteVisibility = n?.visibility ?? defaultVisibility(kind);
  return `
    <form class="form" id="noteForm" novalidate>
      <wa-input label="ชื่อ" data-nf="title" ${n ? "" : "autofocus"} required maxlength="200" value="${esc(n?.title ?? "")}" placeholder="เช่น ทำไมเลือก SQLite แทน Postgres"></wa-input>
      <wa-textarea label="เนื้อหา (markdown)" data-nf="body" rows="6" resize="auto" value="${esc(n?.body ?? "")}"
        placeholder="เขียนเป็น markdown ได้ ใส่ลิงก์ได้"></wa-textarea>
      <div class="grid-3">
        <wa-select label="ชนิด" data-nf="kind" value="${kind}">
          ${NOTE_KINDS.map((k) => `<wa-option value="${k}"><wa-icon slot="start" name="${NOTE_KIND_LABELS[k].icon}"></wa-icon>${esc(NOTE_KIND_LABELS[k].label)}</wa-option>`).join("")}
        </wa-select>
        <wa-select label="ระบบ" data-nf="project" value="${project ? optionValue(project) : NONE}">
          <wa-option value="${NONE}">— ไม่ผูกระบบ —</wa-option>
          ${projectOptions(project)}
        </wa-select>
        <wa-input label="Ticket (ถ้ามี)" data-nf="ticket" class="code-input" value="${esc(n?.ticket ?? d.ticket)}" placeholder="เช่น PAY-GW-6"></wa-input>
      </div>
      <wa-input label="tag (คั่นด้วยจุลภาค)" data-nf="tags" value="${esc((n?.tags ?? []).join(", "))}" placeholder="เช่น sqlite, deploy"></wa-input>
      <wa-radio-group label="ใครเห็นได้" data-nf="visibility" orientation="horizontal" value="${visibility}"
        hint="ชนิดทั่วไปเริ่มที่ เฉพาะคุณ · Agent ไม่เห็นโน้ต เฉพาะคุณ ไม่ว่าทางไหน">
        <wa-radio appearance="button" value="agents">Agent เห็นได้</wa-radio>
        <wa-radio appearance="button" value="owner-only"><wa-icon name="lock"></wa-icon> เฉพาะคุณ</wa-radio>
      </wa-radio-group>
      ${dialogState.error ? `<wa-callout variant="danger" size="small" role="alert">${esc(dialogState.error)}</wa-callout>` : ""}
      <p class="muted small">บอร์ดไม่รับความลับ — ถ้าเนื้อหาดูเหมือน key / token / รหัสผ่าน จะเตือนหลังบันทึก · <kbd>⌘/Ctrl</kbd> + <kbd>Enter</kbd> บันทึก</p>
    </form>
    <wa-button slot="footer" appearance="outlined" ${n ? "data-note-cancel-edit" : 'data-dialog="close"'}>ยกเลิก</wa-button>
    <wa-button slot="footer" variant="brand" type="submit" form="noteForm" data-note-save>${n ? "บันทึก" : "จดโน้ต"}</wa-button>`;
}

function formValues() {
  const v = (name: string) => (dialog.querySelector<HTMLElement & { value: string }>(`[data-nf='${name}']`)?.value ?? "").trim();
  const project = fromOptionValue(v("project"));
  return {
    title: v("title"),
    body: v("body"),
    kind: v("kind") as NoteKind,
    project: project === NONE ? null : project,
    ticket: v("ticket").toUpperCase() || null,
    tags: v("tags").split(",").map((t) => t.trim()).filter(Boolean),
    visibility: v("visibility") as NoteVisibility,
  };
}

let saving = false;

async function save() {
  if (saving || (dialogState.mode !== "new" && dialogState.mode !== "edit")) return;
  const values = formValues();
  if (!values.title) {
    dialog.querySelector<HTMLElement>("[data-nf='title']")?.focus();
    return;
  }
  const button = dialog.querySelector<HTMLElement & { loading: boolean }>("[data-note-save]");
  saving = true;
  if (button) button.loading = true;
  try {
    let res: NoteWrite;
    if (dialogState.mode === "new") {
      const { project, ticket, ...rest } = values;
      res = await api<NoteWrite>("/api/notes", {
        body: { ...rest, ...(project ? { project } : {}), ...(ticket ? { ticket } : {}) },
      });
    } else {
      res = await api<NoteWrite>(`/api/notes/${dialogState.id}`, { method: "PATCH", body: values });
    }
    upsert(res.note);
    const wasNew = dialogState.mode === "new";
    if (res.warnings.length) {
      // Saved, but show what looked like a secret right on the note.
      dialogState.mode = "view";
      dialogState.id = res.note.id;
      dialogState.warnings = res.warnings;
      renderDialog();
      ctx.toast("บันทึกแล้ว — แต่เนื้อหาดูเหมือนมีความลับ", "warning");
    } else {
      if (wasNew) dialog.open = false;
      else {
        dialogState.mode = "view";
        renderDialog();
      }
      ctx.toast(wasNew ? `จดโน้ต "${res.note.title}" แล้ว` : "บันทึกโน้ตแล้ว", "success");
    }
  } catch (err) {
    dialogState.error = err instanceof Error ? err.message : String(err);
    const keep = formValues();
    renderDialogKeeping(keep);
  } finally {
    saving = false;
    if (button) button.loading = false;
  }
  await refreshAfterWrite();
}

/** Re-render the form with an error, keeping what was typed. */
function renderDialogKeeping(values: ReturnType<typeof formValues>) {
  renderDialog();
  const set = (name: string, value: string) => {
    const el = dialog.querySelector<HTMLElement & { value: string }>(`[data-nf='${name}']`);
    if (el) el.value = value;
  };
  set("title", values.title);
  set("body", values.body);
  set("kind", values.kind);
  set("project", values.project ? optionValue(values.project) : NONE);
  set("ticket", values.ticket ?? "");
  set("tags", values.tags.join(", "));
  set("visibility", values.visibility);
}

function upsert(note: Note) {
  // The open note stays readable even when it leaves the lists (archived).
  if (fetched?.id === note.id || dialogState.id === note.id) fetched = note;
  for (const list of [state.all, state.results]) {
    const i = list.findIndex((n) => n.id === note.id);
    if (i !== -1) list[i] = note;
  }
}

async function refreshAfterWrite() {
  // SSE brings the same change; refetching here keeps the page right even when live is down.
  clearTimeout(refetch);
  await refresh(true);
}

async function patch(id: number, body: Record<string, unknown>, message: string) {
  try {
    const res = await api<NoteWrite>(`/api/notes/${id}`, { method: "PATCH", body });
    upsert(res.note);
    ctx.toast(message, "success");
  } catch (err) {
    ctx.toast(err instanceof Error ? err.message : String(err), "danger");
  }
  renderDialog();
  await refreshAfterWrite();
}

/** Delete for good, after asking (there is no undo; เก็บถาวร is the soft way). */
async function remove(n: Note) {
  const ok = await ask(`ลบโน้ต "${n.title}" ถาวร? ลบแล้วกู้คืนไม่ได้ ถ้าแค่ไม่อยากเห็นให้ใช้ "เก็บถาวร"`, { confirmLabel: "ลบโน้ต", danger: true });
  if (ok === null) return;
  try {
    await api(`/api/notes/${n.id}`, { method: "DELETE" });
    state.all = state.all.filter((x) => x.id !== n.id);
    state.results = state.results.filter((x) => x.id !== n.id);
    if (fetched?.id === n.id) fetched = null;
    dialog.open = false;
    ctx.toast(`ลบโน้ต "${n.title}" แล้ว`, "success");
  } catch (err) {
    ctx.toast(err instanceof Error ? err.message : String(err), "danger");
  }
  await refreshAfterWrite();
}

async function review(id: number) {
  try {
    const { note } = await api<{ note: Note }>(`/api/notes/${id}/review`, { body: {} });
    upsert(note);
    ctx.toast(`ตรวจ "${note.title}" แล้ว`, "success");
  } catch (err) {
    ctx.toast(err instanceof Error ? err.message : String(err), "danger");
  }
  renderDialog();
  await refreshAfterWrite();
}

/* ===== Events ===== */

function onClick(e: MouseEvent) {
  const target = e.target as HTMLElement;
  const reviewBtn = target.closest<HTMLElement>("[data-note-review]");
  if (reviewBtn) {
    e.stopPropagation();
    return void review(Number(reviewBtn.dataset.noteReview));
  }
  if (target.closest("[data-note-new]")) return openNew();
  const viewBtn = target.closest<HTMLElement>("[data-note-view]");
  if (viewBtn) {
    e.stopPropagation();
    return void openById(Number(viewBtn.dataset.noteView));
  }
  const liftBtn = target.closest<HTMLElement>("[data-note-lift]");
  if (liftBtn) {
    e.stopPropagation();
    return void lift(liftBtn.dataset.noteLift!);
  }
  if (target.closest("[data-note-filter-clear]")) {
    state.filter = { ...EMPTY_FILTER };
    writeHash();
    return void refreshResults().then(() => ctx.render());
  }
  const row = target.closest<HTMLElement>("[data-note-open]");
  if (row && !target.closest("a, wa-button")) return void openById(Number(row.dataset.noteOpen));
  if (!dialog.contains(target)) return;
  if (target.closest("[data-note-close]")) dialog.open = false;
  const n = openNote();
  if (!n) return;
  if (target.closest("[data-note-edit]")) {
    dialogState.mode = "edit";
    dialogState.error = "";
    dialogState.warnings = [];
    dialogState.visibilityTouched = true;
    renderDialog();
    requestAnimationFrame(() => dialog.querySelector<HTMLElement>("[data-nf='body']")?.focus());
  } else if (target.closest("[data-note-cancel-edit]")) {
    dialogState.mode = "view";
    renderDialog();
  } else if (target.closest("[data-note-pin]")) {
    void patch(n.id, { pinned: !n.pinned }, n.pinned ? "เลิกปักหมุดแล้ว" : "ปักหมุดแล้ว");
  } else if (target.closest("[data-note-archive]")) {
    void patch(n.id, { archived: !n.archivedAt }, n.archivedAt ? "เลิกเก็บถาวรแล้ว" : "เก็บถาวรแล้ว");
  } else if (target.closest("[data-note-delete]")) {
    void remove(n);
  } else if (target.closest("[data-note-to-project]")) {
    void toProject(n);
  } else if (target.closest("[data-note-to-plan]")) {
    void toPlan(n);
  }
}

/* ===== Bridges (ticket 04): lift into a note, grow an idea into work ===== */

/**
 * `เก็บเป็นโน้ต` on a decided todo (`request:<id>`) or an owner's timeline line
 * (`activity:<id>`). Once lifted it reads `ดูโน้ต` and opens that note.
 */
export function liftButton(what: "request" | "activity", id: number): string {
  const noteId = state.sources[`${what}:${id}`];
  if (noteId !== undefined) {
    return `<wa-button size="xs" appearance="plain" data-note-view="${noteId}" title="เก็บเป็นโน้ตแล้ว — เปิดโน้ต"><wa-icon slot="start" name="book"></wa-icon>ดูโน้ต</wa-button>`;
  }
  return `<wa-button size="xs" appearance="plain" data-note-lift="${what}:${id}" title="เก็บเป็นโน้ตในคลังโน้ต"><wa-icon slot="start" name="pen"></wa-icon>เก็บเป็นโน้ต</wa-button>`;
}

async function lift(ref: string) {
  const [what, id] = ref.split(":");
  try {
    const res = await fetch(`/api/notes/from-${what}/${id}`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message ?? `HTTP ${res.status}`);
    const note = (data as NoteWrite).note;
    fetched = note;
    ctx.toast(res.status === 201 ? `เก็บเป็นโน้ตแล้ว: ${note.title}` : "เคยเก็บเป็นโน้ตแล้ว — เปิดโน้ตเดิม", "success");
    await openById(note.id);
    if (res.status === 201) dialogState.warnings = (data as NoteWrite).warnings;
    renderDialog();
  } catch (err) {
    ctx.toast(err instanceof Error ? err.message : String(err), "danger");
  }
  await refreshAfterWrite();
}

async function toProject(n: Note) {
  const code = await ask("แปลงไอเดียเป็นระบบใหม่ (เฟส Idea / Scoping)", {
    confirmLabel: "สร้างระบบ",
    input: { label: `รหัสระบบ — ชื่อระบบจะเป็น "${n.title}"`, placeholder: "เช่น BARBER" },
  });
  if (!code) return;
  try {
    const res = await api<{ project: Project; note: Note }>(`/api/notes/${n.id}/to-project`, { body: { code } });
    upsert(res.note);
    ctx.toast(`สร้างระบบ ${res.project.code} แล้ว`, "success");
    dialog.open = false;
    location.hash = projectHref(res.project.code);
  } catch (err) {
    ctx.toast(err instanceof Error ? err.message : String(err), "danger");
  }
  await refreshAfterWrite();
}

/** Send to the planner. With several planners that can be woken, the owner picks one. */
async function toPlan(n: Note) {
  let planners: Agent[];
  try {
    planners = (await api<{ agents: Agent[] }>("/api/agents")).agents.filter((a) => a.role === "planner" && a.dispatch);
  } catch (err) {
    return ctx.toast(err instanceof Error ? err.message : String(err), "danger");
  }
  if (!planners.length) {
    return ctx.toast("ยังไม่มี Agent ผู้วางแผนที่ตั้งคำสั่งปลุก (dispatch) — ตั้งได้ที่หน้า Agent", "warning");
  }
  const agent = planners.length === 1 ? ((await ask(`ส่งไอเดีย "${n.title}" ให้ ${planners[0]!.name} วางแผน?`, { confirmLabel: "ส่งไปวางแผน" })) === null ? null : planners[0]!) : await choosePlanner(planners);
  if (!agent) return;
  try {
    await api(`/api/notes/${n.id}/to-plan`, { body: { agent: agent.id } });
    ctx.toast(`ส่งให้ ${agent.name} วางแผนแล้ว — แผนจะกลับมาให้ตรวจ`, "success");
  } catch (err) {
    ctx.toast(err instanceof Error ? err.message : String(err), "danger");
  }
}

function choosePlanner(planners: Agent[]): Promise<Agent | null> {
  const chooser = document.createElement("wa-dialog") as Dialog;
  chooser.setAttribute("label", "ส่งให้ผู้วางแผนตัวไหน?");
  chooser.style.setProperty("--width", "440px");
  chooser.innerHTML = `
    <div class="stack-sm">
      ${planners.map((a) => `<wa-button appearance="outlined" data-pick-planner="${esc(a.id)}"><wa-icon slot="start" name="robot"></wa-icon>${esc(a.name)}</wa-button>`).join("")}
    </div>
    <wa-button slot="footer" appearance="outlined" data-dialog="close">ยกเลิก</wa-button>`;
  document.body.append(chooser);
  return new Promise((resolve) => {
    let picked: Agent | null = null;
    chooser.addEventListener("click", (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>("[data-pick-planner]")?.dataset.pickPlanner;
      if (!id) return;
      picked = planners.find((a) => a.id === id) ?? null;
      chooser.open = false;
    });
    chooser.addEventListener("wa-after-hide", (e) => {
      if (e.target !== chooser) return;
      chooser.remove();
      resolve(picked);
    });
    requestAnimationFrame(() => (chooser.open = true));
  });
}

/** Fields where the N key is text, not the shortcut. */
const EDITABLE = "input, textarea, select, wa-input, wa-textarea, wa-select, [contenteditable=''], [contenteditable='true']";

function onKeydown(e: KeyboardEvent) {
  const target = e.target as HTMLElement;
  const row = target.closest?.<HTMLElement>("[data-note-open]");
  if (row && (e.key === "Enter" || e.key === " ") && target === row) {
    e.preventDefault();
    return void openById(Number(row.dataset.noteOpen));
  }
  // N opens quick capture from any page. `code` so a Thai keyboard layout works too.
  if (e.code !== "KeyN" || e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.isComposing) return;
  if (e.composedPath().some((el) => el instanceof Element && el.matches(EDITABLE))) return;
  if (dialog.open) return;
  e.preventDefault();
  openNew();
}
