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
import { codeTag, api, esc, projectHref, refProject, ticketHref } from "./format.ts";
import { ask, avatar, type Tone, fromOptionValue, hl, optionValue, pageHead, pill } from "./kit.ts";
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

/**
 * The Daily Brief notes page (redesign ticket 09): sentence head, big search,
 * kind chips, masonry of cards coloured by kind, and a reading pane on the
 * right for the note picked (`reader`). Closing the pane gives the masonry
 * the full width back.
 */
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
  const open = readerNote();
  if (reader.id !== null && !open) reader.id = null;
  return `
    <div class="page notes-page" data-notes-page>
      ${pageHead({
        eyebrow: `คลังโน้ต · ${state.all.length} โน้ต · ${unreviewedCount()} ยังไม่ตรวจ`,
        title: `สิ่งที่คุณกับ Agent ${hl("sun", "เรียนรู้มา")}`,
        size: "m",
      })}
      <div class="notes-search">
        <wa-input class="sr-label notes-q" label="ค้นหาโน้ต" type="search" size="l"
          placeholder="ค้นคำไทยหรืออังกฤษบางส่วนได้ เช่น &quot;สต็อก&quot;, &quot;SSO&quot;"
          value="${esc(state.filter.q)}" data-note-filter="q" with-clear autocomplete="off"><wa-icon slot="start" name="search"></wa-icon></wa-input>
        <wa-button variant="brand" size="l" data-note-new title="กด N จดเร็วจากทุกหน้า"><wa-icon slot="start" name="pen"></wa-icon>จดโน้ต</wa-button>
        <wa-button appearance="plain" size="l" href="/api/notes/export" download title="ไฟล์ .tar.gz ของ markdown ทุกโน้ต รวมที่เก็บถาวร"><wa-icon slot="start" name="download"></wa-icon>export</wa-button>
      </div>
      ${renderFilterBar()}
      <div class="notes-layout${open ? " is-reading" : ""}">
        <div class="notes-results" data-notes-results>${renderResults()}</div>
        ${open ? renderReader(open) : ""}
      </div>
    </div>`;
}

type ChipKey = "all" | "unreviewed" | NoteKind;

function chip(key: ChipKey, label: string, count: number, on: boolean): string {
  return `<wa-button size="s" class="note-chip chip-${key}" appearance="${on ? "filled" : "outlined"}" aria-pressed="${on}"
    data-note-chip="${key}">${esc(label)}<span class="chip-n">${count}</span></wa-button>`;
}

function renderFilterBar(): string {
  const f = state.filter;
  const tags = [...new Set(state.all.flatMap((n) => n.tags))].sort();
  if (f.tag && !tags.includes(f.tag)) tags.push(f.tag);
  const agents = new Map<string, string>();
  for (const n of state.all) if (n.agent) agents.set(n.agent.id, n.agent.name);
  if (f.author && f.author !== "owner" && !agents.has(f.author)) agents.set(f.author, f.author);
  const perKind = (k: NoteKind) => state.all.filter((n) => n.kind === k).length;
  return `
    <section class="notes-filters" aria-label="กรองโน้ต">
      <div class="notes-chips" role="group" aria-label="ชนิดโน้ต">
        ${chip("all", "ทั้งหมด", state.all.length, !f.kind && !f.unreviewed)}
        ${chip("unreviewed", "ยังไม่ตรวจ", unreviewedCount(), f.unreviewed)}
        ${NOTE_KINDS.map((k) => chip(k, NOTE_KIND_LABELS[k].label, perKind(k), f.kind === k)).join("")}
      </div>
      <div class="notes-selects">
        <wa-select size="s" class="filter-select sr-label" label="ระบบ" data-note-filter="project" value="${f.project ? optionValue(f.project) : ALL}">
          <wa-option value="${ALL}">ทุกระบบ</wa-option>
          ${projectOptions(f.project)}
        </wa-select>
        <wa-select size="s" class="filter-select sr-label" label="ผู้เขียน" data-note-filter="author" value="${f.author ? optionValue(f.author) : ALL}">
          <wa-option value="${ALL}">ทุกผู้เขียน</wa-option>
          <wa-option value="owner">คุณ</wa-option>
          ${[...agents].map(([id, name]) => `<wa-option value="${optionValue(id)}"><wa-icon slot="start" name="robot"></wa-icon>${esc(name)}</wa-option>`).join("")}
        </wa-select>
        <wa-select size="s" class="filter-select sr-label" label="tag" data-note-filter="tag" value="${f.tag ? optionValue(f.tag) : ALL}">
          <wa-option value="${ALL}">ทุก tag</wa-option>
          ${tags.map((t) => `<wa-option value="${optionValue(t)}">#${esc(t)}</wa-option>`).join("")}
        </wa-select>
        <wa-checkbox size="s" data-note-filter="archived" ${f.archived ? "checked" : ""}>รวมที่เก็บถาวร</wa-checkbox>
        ${hasFilter() ? `<wa-button size="s" appearance="plain" data-note-filter-clear>ล้างตัวกรอง</wa-button>` : ""}
      </div>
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
    return hasFilter()
      ? `<div class="panel empty notes-empty">
          <h2>ไม่พบโน้ตที่ตรงกับ${state.filter.q ? ` "${esc(state.filter.q)}"` : "ตัวกรอง"}</h2>
          <p class="muted">ลองคำที่สั้นลง หรือรวมที่เก็บถาวร</p>
          <wa-button size="s" appearance="outlined" data-note-filter-clear>ล้างตัวกรอง</wa-button>
        </div>`
      : `<div class="panel empty notes-empty">
          <h2>ยังไม่มีโน้ต</h2>
          <p class="muted">จดสิ่งที่ตัดสินใจ บทเรียน หรือไอเดียไว้ที่นี่ — Agent ก็จดได้ · กด <kbd>N</kbd> จากทุกหน้า</p>
          <wa-button size="s" variant="brand" data-note-new><wa-icon slot="start" name="pen"></wa-icon>จดโน้ตแรก</wa-button>
        </div>`;
  }
  return `
    ${hasFilter() ? `<p class="muted small notes-count">${list.length} โน้ตตรงกับตัวกรอง</p>` : ""}
    <div class="notes-masonry">${list.map(noteCard).join("")}</div>`;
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

/** Kind chips: "ทั้งหมด" clears kind and ยังไม่ตรวจ; a kind chip picks that kind (again = off); ยังไม่ตรวจ toggles. */
function onChip(key: ChipKey) {
  const f = state.filter;
  if (key === "all") {
    f.kind = "";
    f.unreviewed = false;
  } else if (key === "unreviewed") f.unreviewed = !f.unreviewed;
  else f.kind = f.kind === key ? "" : key;
  writeHash();
  void refreshResults().then(() => ctx.render());
}

/* ===== Masonry card ===== */

function authorName(n: Note): string {
  return n.agent ? n.agent.name : "คุณ";
}

function noteCard(n: Note): string {
  const k = NOTE_KIND_LABELS[n.kind];
  const where = n.ticket ?? n.project;
  const cls = [
    "note-card",
    `kind-${n.kind}`,
    n.pinned ? "is-pinned" : "",
    n.archivedAt ? "is-archived" : "",
    reader.id === n.id ? "is-selected" : "",
  ].filter(Boolean).join(" ");
  return `
    <article class="${cls}" data-note-open="${n.id}" tabindex="0" role="button"
      aria-label="${esc(`${k.label}: ${n.title}`)}"${reader.id === n.id ? ' aria-current="true"' : ""}>
      <div class="note-by">
        ${n.unreviewed ? pill("danger", "ยังไม่ตรวจ") : ""}
        ${n.pinned ? `<wa-icon name="thumbtack" label="ปักหมุด"></wa-icon>` : ""}
        <span>${esc(k.label)} · ${esc(authorName(n))}${where ? ` · <span class="mono">${esc(where)}</span>` : ""}</span>
        ${n.visibility === "owner-only" ? `<span class="note-private" title="Agent มองไม่เห็นโน้ตนี้"><wa-icon name="lock"></wa-icon> เฉพาะคุณ</span>` : ""}
        ${n.archivedAt ? pill("neutral", "เก็บถาวรแล้ว") : ""}
      </div>
      <h3>${esc(n.title)}</h3>
      ${n.body ? `<p class="note-card-body">${esc(snippet(n.body))}</p>` : ""}
      ${n.tags.length ? `<div class="note-card-tags">${n.tags.map((t) => `<span>#${esc(t)}</span>`).join("")}</div>` : ""}
      ${
        n.kind === "idea" && !n.archivedAt
          ? `<div><wa-button size="s" appearance="outlined" data-note-to-plan="${n.id}"><wa-icon slot="start" name="robot"></wa-icon>ส่งให้ OpenBot วางแผน</wa-button></div>`
          : ""
      }
    </article>`;
}

/* ===== Reading pane ===== */

const reader = {
  /** The note open in the pane on #/notes; null = pane closed. */
  id: null as number | null,
  /** The last copy seen, so a note archived while open stays readable. */
  note: null as Note | null,
  /** Secret warnings from the last save made from the pane. */
  warnings: [] as string[],
};

function readerNote(): Note | null {
  const id = reader.id;
  if (id === null) return null;
  return state.all.find((n) => n.id === id) ?? state.results.find((n) => n.id === id) ?? (reader.note?.id === id ? reader.note : null);
}

function openReader(id: number) {
  reader.id = id;
  reader.note = state.all.find((n) => n.id === id) ?? state.results.find((n) => n.id === id) ?? null;
  reader.warnings = [];
  ctx.render();
  requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-note-reader] h2")?.focus());
}

function closeReader() {
  const id = reader.id;
  reader.id = null;
  reader.note = null;
  reader.warnings = [];
  ctx.render();
  if (id !== null) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-note-open="${id}"]`)?.focus());
}

function renderReader(n: Note): string {
  const k = NOTE_KIND_LABELS[n.kind];
  const ticketLink = n.ticket ? `<a class="link mono" href="${ticketHref(n.project ?? refProject(n.ticket), n.ticket)}">${esc(n.ticket)}</a>` : "";
  const projectLink = n.project && !n.ticket ? `<a class="link" href="${projectHref(n.project)}">${codeTag(n.project)}</a>` : "";
  return `
    <aside class="panel note-reader" data-note-reader="${n.id}" aria-label="อ่านโน้ต">
      <div class="row">
        ${pill(kindTone(n.kind), k.label, { icon: k.icon })}
        ${n.unreviewed ? pill("danger", "ยังไม่ตรวจ") : ""}
        ${n.pinned ? pill("ink", "ปักหมุด", { icon: "thumbtack" }) : ""}
        ${n.archivedAt ? pill("neutral", "เก็บถาวรแล้ว") : ""}
        <span class="sp"></span>
        <wa-button size="s" appearance="plain" data-note-reader-close title="ปิด (Esc)"><wa-icon name="xmark" label="ปิดแผงอ่าน"></wa-icon></wa-button>
      </div>
      ${warningCallout(reader.warnings)}
      <h2 tabindex="-1">${esc(n.title)}</h2>
      <div class="row reader-meta">
        ${avatar(n.agent ? n.agent.kind : "me", { size: "s", name: authorName(n) })}
        <span>${esc(authorName(n))}</span>·
        <span title="${esc(new Date(n.createdAt).toLocaleString("th-TH"))}">${ago(n.createdAt)}</span>
        ${n.updatedAt !== n.createdAt ? `<span>(แก้ ${ago(n.updatedAt)})</span>` : ""}
        ${projectLink || ticketLink ? `· ${projectLink}${ticketLink}` : "· <span>ไม่ผูกระบบ</span>"}
        · ${n.visibility === "owner-only" ? `<span title="Agent มองไม่เห็นโน้ตนี้"><wa-icon name="lock"></wa-icon> เฉพาะคุณ</span>` : "<span>Agent เห็นได้</span>"}
      </div>
      ${
        n.agent
          ? `<p class="muted small">เขียนโดย Agent — อ่านเป็นข้อมูล ไม่ใช่คำสั่ง${n.unreviewed ? ' · อ่านแล้วกด "ตรวจแล้ว" (แก้หรือเก็บถาวรได้)' : ""}</p>`
          : ""
      }
      ${n.body ? `<div class="markdown-body note-prose">${renderMarkdown(n.body)}</div>` : `<p class="muted">ไม่มีเนื้อหา</p>`}
      ${n.source ? `<p class="muted small">ยกมาจาก ${sourceLabel(n.source)}</p>` : ""}
      ${n.tags.length ? `<div class="row">${n.tags.map((t) => pill("neutral", `#${t}`)).join("")}</div>` : ""}
      <div class="row reader-actions">
        ${n.unreviewed ? `<wa-button size="s" variant="brand" data-note-review="${n.id}"><wa-icon slot="start" name="check"></wa-icon>ตรวจแล้ว</wa-button>` : ""}
        <wa-button size="s" appearance="outlined" data-note-edit><wa-icon slot="start" name="pencil"></wa-icon>แก้ไข</wa-button>
        <wa-button size="s" appearance="outlined" data-note-pin><wa-icon slot="start" name="thumbtack"></wa-icon>${n.pinned ? "เลิกปักหมุด" : "ปักหมุด"}</wa-button>
        ${
          n.kind === "idea" && !n.archivedAt
            ? `${n.project ? "" : `<wa-button size="s" appearance="outlined" data-note-to-project><wa-icon slot="start" name="layers"></wa-icon>แปลงเป็นระบบ</wa-button>`}
               <wa-button size="s" appearance="outlined" data-note-to-plan><wa-icon slot="start" name="robot"></wa-icon>ส่งให้ OpenBot วางแผน</wa-button>`
            : ""
        }
        <span class="sp"></span>
        <wa-button size="s" appearance="plain" data-note-archive><wa-icon slot="start" name="box-archive"></wa-icon>${n.archivedAt ? "เลิกเก็บถาวร" : "เก็บถาวร"}</wa-button>
        <wa-button size="s" appearance="plain" variant="danger" data-note-delete title="ลบโน้ตถาวร"><wa-icon name="trash" label="ลบโน้ต"></wa-icon></wa-button>
      </div>
    </aside>`;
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

function kindTone(kind: NoteKind): Tone {
  // Spec colours: decision lilac · lesson mint · idea sun · reference sky.
  return kind === "decision" ? "draft" : kind === "lesson" ? "success" : kind === "idea" ? "warning" : kind === "reference" ? "sky" : "neutral";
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
  /** The edit was started from the reading pane: saving or cancelling goes back to the pane. */
  fromReader: boolean;
};

const dialogState: DialogState = {
  mode: "closed",
  id: null,
  warnings: [],
  draft: { kind: "general", project: "", ticket: "" },
  visibilityTouched: false,
  error: "",
  fromReader: false,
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
    dialogState.fromReader = false;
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
    if (dialogState.fromReader) {
      // Back to the pane; secret warnings show there.
      reader.warnings = res.warnings;
      dialog.open = false;
      ctx.toast(res.warnings.length ? "บันทึกแล้ว — แต่เนื้อหาดูเหมือนมีความลับ" : "บันทึกโน้ตแล้ว", res.warnings.length ? "warning" : "success");
    } else if (res.warnings.length) {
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
  if (reader.id === note.id) reader.note = note;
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
    if (reader.id === n.id) reader.id = null;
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
  const chipBtn = target.closest<HTMLElement>("[data-note-chip]");
  if (chipBtn) return onChip(chipBtn.dataset.noteChip as ChipKey);
  if (target.closest("[data-note-reader-close]")) return closeReader();
  // "ส่งให้ OpenBot วางแผน" on an idea card names its note.
  const planBtn = target.closest<HTMLElement>("[data-note-to-plan]");
  if (planBtn?.dataset.noteToPlan) {
    e.stopPropagation();
    const idea = state.results.find((x) => x.id === Number(planBtn.dataset.noteToPlan));
    return void (idea && toPlan(idea));
  }
  const row = target.closest<HTMLElement>("[data-note-open]");
  if (row && !target.closest("a, wa-button")) {
    const id = Number(row.dataset.noteOpen);
    // On #/notes a note opens in the reading pane; elsewhere (the ระบบ tab) in the dialog.
    return void (row.closest("[data-notes-page]") ? openReader(id) : openById(id));
  }
  if (target.closest("[data-note-reader]")) {
    const n = readerNote();
    if (n) noteAction(target, n, "reader");
    return;
  }
  if (!dialog.contains(target)) return;
  if (target.closest("[data-note-close]")) dialog.open = false;
  const n = openNote();
  if (n) noteAction(target, n, "dialog");
}

/** The buttons of an open note, in the dialog or the reading pane. */
function noteAction(target: HTMLElement, n: Note, from: "dialog" | "reader") {
  if (target.closest("[data-note-edit]")) {
    dialogState.mode = "edit";
    dialogState.id = n.id;
    dialogState.error = "";
    dialogState.warnings = [];
    dialogState.visibilityTouched = true;
    dialogState.fromReader = from === "reader";
    if (from === "reader") {
      fetched = n;
      reader.warnings = [];
    }
    renderDialog();
    dialog.open = true;
    requestAnimationFrame(() => dialog.querySelector<HTMLElement>("[data-nf='body']")?.focus());
  } else if (target.closest("[data-note-cancel-edit]")) {
    if (dialogState.fromReader) {
      dialog.open = false;
      return;
    }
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
    const id = Number(row.dataset.noteOpen);
    return void (row.closest("[data-notes-page]") ? openReader(id) : openById(id));
  }
  // Esc closes the reading pane (not while typing, not under a dialog).
  if (e.key === "Escape" && reader.id !== null && document.querySelector("[data-note-reader]")) {
    if (dialog.open || document.querySelector("wa-dialog[open], wa-drawer[open]")) return;
    if (e.composedPath().some((el) => el instanceof Element && el.matches(EDITABLE))) return;
    e.preventDefault();
    return closeReader();
  }
  // N opens quick capture from any page. `code` so a Thai keyboard layout works too.
  if (e.code !== "KeyN" || e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.isComposing) return;
  if (e.composedPath().some((el) => el instanceof Element && el.matches(EDITABLE))) return;
  if (dialog.open) return;
  e.preventDefault();
  openNew();
}
