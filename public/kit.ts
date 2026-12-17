/**
 * The page's UI kit: Web Awesome (ADR-0004), bundled into the board so it
 * works offline inside the single binary (ADR-0002).
 *
 * New UI imports components from here and uses `<wa-*>` elements; add the
 * component's import below when a ticket needs one that is not listed yet.
 * Only components imported here end up in the bundle.
 */
import "@awesome.me/webawesome/dist/styles/themes/default.css";
import "./theme.css";
import { esc } from "./format.ts";
import { PICK_STEPS, PICK_STEP_LABELS, type PickStep } from "../src/core/domain.ts";
import type { AgentKind } from "../src/core/agent-domain.ts";

import { registerIconLibrary } from "@awesome.me/webawesome/dist/webawesome.js";
import "@awesome.me/webawesome/dist/components/badge/badge.js";
import "@awesome.me/webawesome/dist/components/button/button.js";
import "@awesome.me/webawesome/dist/components/button-group/button-group.js";
import "@awesome.me/webawesome/dist/components/callout/callout.js";
import "@awesome.me/webawesome/dist/components/card/card.js";
import "@awesome.me/webawesome/dist/components/checkbox/checkbox.js";
import "@awesome.me/webawesome/dist/components/copy-button/copy-button.js";
import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import "@awesome.me/webawesome/dist/components/drawer/drawer.js";
import "@awesome.me/webawesome/dist/components/icon/icon.js";
import "@awesome.me/webawesome/dist/components/format-bytes/format-bytes.js";
import "@awesome.me/webawesome/dist/components/input/input.js";
import "@awesome.me/webawesome/dist/components/lightbox/lightbox.js";
import "@awesome.me/webawesome/dist/components/lightbox-item/lightbox-item.js";
import "@awesome.me/webawesome/dist/components/option/option.js";
import "@awesome.me/webawesome/dist/components/progress-bar/progress-bar.js";
import "@awesome.me/webawesome/dist/components/progress-ring/progress-ring.js";
import "@awesome.me/webawesome/dist/components/radio/radio.js";
import "@awesome.me/webawesome/dist/components/radio-group/radio-group.js";
import "@awesome.me/webawesome/dist/components/select/select.js";
import "@awesome.me/webawesome/dist/components/spinner/spinner.js";
import "@awesome.me/webawesome/dist/components/tab/tab.js";
import "@awesome.me/webawesome/dist/components/tab-group/tab-group.js";
import "@awesome.me/webawesome/dist/components/tab-panel/tab-panel.js";
import "@awesome.me/webawesome/dist/components/tag/tag.js";
import "@awesome.me/webawesome/dist/components/textarea/textarea.js";
import "@awesome.me/webawesome/dist/components/toast/toast.js";
import "@awesome.me/webawesome/dist/components/tooltip/tooltip.js";

/* ===== Icons: bundled SVG only ===== */

// The kit's default icon library fetches Font Awesome from a CDN. Replace it
// with the few icons the page uses, as data URIs, so nothing leaves the machine.
const ICONS: Record<string, string> = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  xmark: '<path d="M18 6 6 18M6 6l12 12"/>',
  "circle-half-stroke": '<circle cx="12" cy="12" r="9"/><path d="M12 3v18" /><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
  "arrow-left": '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  "arrow-up": '<path d="M12 19V5M5 12l7-7 7 7"/>',
  "arrow-down": '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  "arrow-right": '<path d="M5 12h14M12 5l7 7-7 7"/>',
  play: '<path d="M7 4v16l13-8z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  gauge: '<path d="M4.5 18a9 9 0 1 1 15 0M12 14l4-5"/><circle cx="12" cy="14" r="1"/>',
  link: '<path d="M9 17H7A5 5 0 0 1 7 7h2M15 7h2a5 5 0 0 1 0 10h-2M8 12h8"/>',
  bell: '<path d="M6 16V10a6 6 0 0 1 12 0v6l2 2H4zM10 21h4"/>',
  robot: '<rect x="4" y="8" width="16" height="12" rx="2"/><path d="M12 8V4M9 13v2M15 13v2M2 13v2M22 13v2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  key: '<circle cx="8" cy="16" r="4"/><path d="M11 13l9-9M16 8l3 3"/>',
  "circle-question": '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7M12 17v.01"/>',
  "circle-check": '<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>',
  toolbox: '<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M8 8V5h8v3M3 13h18M9 11.5v3M15 11.5v3"/>',
  "scale-balanced": '<path d="M12 4v16M8 20h8M5 7h14M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0z"/>',
  "graduation-cap": '<path d="M2 9l10-5 10 5-10 5zM6 11.5V16c3 3 9 3 12 0v-4.5M22 9v6"/>',
  lightbulb: '<path d="M9 17c0-2-3-3.5-3-7a6 6 0 0 1 12 0c0 3.5-3 5-3 7zM10 21h4"/>',
  pen: '<path d="M4 20l1-5L16 4l4 4L9 19zM13 7l4 4"/>',
  thumbtack: '<path d="M8 3h8M9 3v7l-3 4h12l-3-4V3M12 14v7"/>',
  book: '<path d="M12 6c-2-2-5-2-9-2v14c4 0 7 0 9 2 2-2 5-2 9-2V4c-4 0-7 0-9 2zM12 6v14"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5"/>',
  clipboard: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 2h6v4H9zM9 11h6M9 15h6"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v4h4"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M21 16l-5-5L6 20"/>',
  folder: '<path d="M3 6h6l2 2h10v11H3z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  "code-branch": '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10M18 9c0 4-12 2-12 6"/>',
  asterisk: '<path d="M12 4v16M5 8l14 8M19 8L5 16"/>',
  code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>',
  terminal: '<path d="M4 6l6 6-6 6M12 18h8"/>',
  "arrow-pointer": '<path d="M5 3l14 8-6 2-3 6z"/>',
  desktop: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  plug: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/>',
  // Ticket panel property rows
  "circle-dot": '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2" fill="currentColor"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  "git-pull-request": '<circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/><path d="M6 8v8M18 16V9a2 2 0 0 0-2-2h-4M14 5l-2 2 2 2"/>',
  "align-left": '<path d="M4 6h16M4 12h10M4 18h14"/>',
  paperclip: '<path d="m20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7"/>',
  // Daily Brief (DESIGN.md): brand, menus and sub-tabs
  sparkle: '<path d="M12 3c.6 4.6 3.4 7.4 8 8-4.6.6-7.4 3.4-8 8-.6-4.6-3.4-7.4-8-8 4.6-.6 7.4-3.4 8-8z" fill="currentColor"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>',
  inbox: '<path d="M3 13l3-8h12l3 8v6H3zM3 13h5l1 3h6l1-3h5"/>',
  crosshairs: '<circle cx="12" cy="12" r="8"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',
  "grid-2": '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 10v10"/>',
  columns: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16M15 4v16"/>',
  "bars-staggered": '<path d="M4 6h10M8 12h12M6 18h9"/>',
  "list-ol": '<path d="M10 6h11M10 12h11M10 18h11M4 4h1v4M4 8h2M4 14h2l-2 4h2"/>',
  "wave-pulse": '<path d="M2 12h4l3-7 4 14 3-7h6"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  // Todo kinds and actions
  hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11M11 10V4.5a1.5 1.5 0 0 1 3 0V11M14 10.5V6a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-7 7 6 6 0 0 1-5-3l-2.5-4.5a1.5 1.5 0 0 1 2.5-1.5L8 14"/>',
  "thumbs-up": '<path d="M7 11v9H4v-9zM7 11l4-8a2 2 0 0 1 2 2v4h6a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.8 20H7"/>',
  "list-check": '<path d="M11 6h10M11 12h10M11 18h10M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  forward: '<path d="M5 5l8 7-8 7zM13 5l8 7-8 7z"/>',
  "rotate-left": '<path d="M4 4v6h6"/><path d="M4.5 10A8 8 0 1 1 6 17"/>',
  "rotate-right": '<path d="M20 4v6h-6"/><path d="M19.5 10A8 8 0 1 0 18 17"/>',
  "arrow-up-right": '<path d="M7 17 17 7M8 7h9v9"/>',
  "chevron-left": '<path d="m15 18-6-6 6-6"/>',
  "chevron-right": '<path d="m9 18 6-6-6-6"/>',
  "chevron-up": '<path d="m18 15-6-6-6 6"/>',
  "chevron-down": '<path d="m6 9 6 6 6-6"/>',
  "triangle-exclamation": '<path d="M12 3 2 20h20zM12 10v4M12 17v.01"/>',
  "circle-xmark": '<circle cx="12" cy="12" r="9"/><path d="m15 9-6 6M9 9l6 6"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  "box-archive": '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v11h14V9M10 13h4"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  "message": '<path d="M4 5h16v11H9l-5 4z"/>',
  "paper-plane": '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/>',
  wifi: '<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01"/>',
  "wifi-slash": '<path d="M3 3l18 18M8.5 16a5 5 0 0 1 7 0M5 12.5a10 10 0 0 1 5-2.7M14.5 9.9A10 10 0 0 1 19 12.5M2 9a15 15 0 0 1 4.5-2.9M11 5a15 15 0 0 1 11 4M12 19.5h.01"/>',
  "keyboard": '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
};

const svg = (body: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`,
  )}`;

registerIconLibrary("default", {
  resolver: (name: string) => (ICONS[name] ? svg(ICONS[name]) : ""),
});

/* ===== Status pills: one colour set for statuses everywhere ===== */

/**
 * Kit variants plus the board's own hues. With the Daily Brief theme the kit
 * variants carry DESIGN.md's colours: success = mint, warning = sun,
 * danger = coral, brand = the primary blue, neutral = ink on sunk paper.
 * `draft` = lilac, `sky` = sky, `ink` = solid ink (drawn on `neutral`).
 */
export type Tone = "success" | "warning" | "danger" | "brand" | "neutral" | "draft" | "sky" | "ink";

/**
 * What a colour means (DESIGN.md "ความหมายของสี"). Pick a pill by meaning
 * with `meaningPill`, so the same thing has the same colour on every page.
 */
export const MEANING = {
  /** An Agent is stopped waiting on the owner */
  waiting: "danger",
  blocked: "danger",
  atRisk: "warning",
  /** The current step / the ระบบ named in a heading */
  current: "warning",
  onTrack: "success",
  done: "success",
  working: "success",
  plan: "draft",
  draft: "draft",
  decision: "draft",
  login: "sky",
  reference: "sky",
  idle: "neutral",
} as const satisfies Record<string, Tone>;
export type Meaning = keyof typeof MEANING;

const OWN_TONES: Partial<Record<Tone, string>> = { draft: "tone-draft", sky: "tone-sky", ink: "tone-ink" };

/**
 * A status pill (เฟส, สุขภาพงาน, สถานะ Ticket, PR, todo …) in the board's
 * colour set, as a kit `<wa-tag>`. (`<wa-badge>` is a live region; keep it
 * for counts that change.)
 */
export function pill(tone: Tone, label: string, opts: { dot?: boolean; icon?: string; title?: string } = {}): string {
  const own = OWN_TONES[tone];
  const variant = own ? "neutral" : tone;
  const cls = own ? `pill ${own}` : "pill";
  const title = opts.title ? ` title="${esc(opts.title)}"` : "";
  const dot = opts.dot ? '<span class="dot" aria-hidden="true"></span>' : "";
  const icon = opts.icon ? `<wa-icon name="${esc(opts.icon)}"></wa-icon>` : "";
  return `<wa-tag variant="${variant}" appearance="filled" size="s" pill class="${cls}"${title}>${dot}${icon}${esc(label)}</wa-tag>`;
}

/** A count that changes (tab badges): `<wa-badge>` announces updates politely. */
export function countBadge(tone: Exclude<Tone, "draft" | "sky" | "ink">, count: number, opts: { loud?: boolean } = {}): string {
  return `<wa-badge variant="${tone}" appearance="${opts.loud ? "accent" : "filled"}" pill>${count}</wa-badge>`;
}

/** A pill coloured by what it means (`MEANING`), not by a hand-picked tone. */
export function meaningPill(meaning: Meaning, label: string, opts: Parameters<typeof pill>[2] = {}): string {
  return pill(MEANING[meaning], label, opts);
}

/* ===== Sentence headings (DESIGN.md "หัวหน้าแบบประโยค") ===== */

/** Highlight colours for words inside a heading: coral = รอคุณ, mint = Agent ทำอยู่, sun = ชื่อระบบ. */
export type Highlight = "coral" | "sun" | "mint" | "lilac" | "sky";

/** One highlighted run inside a sentence heading: a pill-shaped band of colour. `text` is escaped. */
export function hl(hue: Highlight, text: string): string {
  return `<span class="hl hl-${hue}">${esc(text)}</span>`;
}

export type PageHeadOptions = {
  /** Small upper-case line above the title: page name, a count, a date. Escaped. */
  eyebrow: string;
  /**
   * The big sentence. HTML: escape your own words with `esc` and mark the
   * important ones with `hl`, e.g. `` `มี ${hl("coral", "3 เรื่อง")} รอคุณ` ``.
   */
  title: string;
  /** Serif sentence under the title (what to do first). Escaped. */
  lede?: string;
  /** Smaller title for pages that are lists rather than a brief. */
  size?: "l" | "m";
  /** Extra HTML at the end of the eyebrow line (e.g. a pill). */
  aside?: string;
};

/** The head every page starts with: eyebrow → sentence title → serif lede. */
export function pageHead(o: PageHeadOptions): string {
  return `
    <header class="page-head${o.size === "m" ? " page-head-m" : ""}">
      <div class="eyebrow">${esc(o.eyebrow)}${o.aside ? ` ${o.aside}` : ""}</div>
      <h1>${o.title}</h1>
      ${o.lede ? `<p class="lede">${esc(o.lede)}</p>` : ""}
    </header>`;
}

/* ===== pick-task step bar ===== */

export type StepBarInput = {
  /** pick-task step the Agent last reported; null before it starts */
  step: PickStep | null;
  /** Stopped at that step because the Agent ran out of quota */
  quotaStop?: object | boolean | null;
  /** Ticket ref, for the screen-reader label */
  ref: string;
};

/**
 * The seven pick-task steps as segments: done = mint, current = sun,
 * stopped (quota) = coral, the rest a hairline. `compact` = one row of short
 * segments with "step · n/7" beside it (Agent cards); otherwise the full-width
 * bar with a caption under it.
 */
export function stepBar(t: StepBarInput, opts: { compact?: boolean } = {}): string {
  const total = PICK_STEPS.length;
  const current = t.step ? PICK_STEPS.indexOf(t.step) : -1;
  const segments = PICK_STEPS.map((step, i) => {
    const state = i < current ? "done" : i === current ? (t.quotaStop ? "stopped" : "current") : "pending";
    const word = { done: "เสร็จแล้ว", current: "กำลังทำ", stopped: "หยุดเพราะโควตา", pending: "ยังไม่ถึง" }[state];
    return `<li class="seg is-${state}" title="${esc(`${PICK_STEP_LABELS[step]} — ${word}`)}"${state === "current" || state === "stopped" ? ' aria-current="step"' : ""}><span class="sr-only">${esc(`${PICK_STEP_LABELS[step]}: ${word}`)}</span></li>`;
  }).join("");
  const label = `ขั้นตอน pick-task ของ ${esc(t.ref)}`;
  if (opts.compact) {
    const caption = t.step ? `${esc(PICK_STEP_LABELS[t.step])} · ${current + 1}/${total}` : "ยังไม่เริ่ม";
    return `<div class="step-bar is-compact"><ol class="step-segs" aria-label="${label}">${segments}</ol><span class="step-caption">${caption}</span></div>`;
  }
  const caption = t.step
    ? `${t.quotaStop ? '<wa-icon name="gauge"></wa-icon> หยุดเพราะโควตา ที่' : "ขั้นตอน"} ${current + 1}/${total}: <span class="fg">${esc(PICK_STEP_LABELS[t.step])}</span>`
    : "ยังไม่มี Agent รายงานว่าเริ่มทำ";
  return `<div class="step-bar">
    <ol class="step-segs" aria-label="${label}">${segments}</ol>
    <div class="muted small">${caption}</div>
  </div>`;
}

/* ===== Avatars ===== */

/** Who did something: an Agent kind, the owner ("me") or Git. */
export type AvatarWho = AgentKind | "me" | "git";

const AVATARS: Record<AvatarWho, { label: string; initials: string; hue: string }> = {
  "claude-code": { label: "Claude Code", initials: "CC", hue: "#e0896a" },
  opencode: { label: "OpenCode", initials: "OC", hue: "#d9d4cc" },
  codex: { label: "Codex", initials: "CX", hue: "#9fd3bd" },
  openbot: { label: "OpenBot", initials: "OB", hue: "#c9bcff" },
  cursor: { label: "Cursor", initials: "CU", hue: "#b9c6d8" },
  custom: { label: "REST / อื่น ๆ", initials: "AG", hue: "#e3d6b8" },
  me: { label: "ฉัน", initials: "ฉัน", hue: "var(--sun)" },
  git: { label: "Git", initials: "git", hue: "#9fd3bd" },
};

/**
 * A round avatar: initials on the kind's colour (always dark text, both
 * themes). `name` replaces the kind's label in the tooltip.
 */
export function avatar(who: AvatarWho, opts: { size?: "s" | "m" | "l"; name?: string } = {}): string {
  const a = AVATARS[who] ?? AVATARS.custom;
  const size = opts.size && opts.size !== "m" ? ` av-${opts.size}` : "";
  const title = opts.name ? `${opts.name} · ${a.label}` : a.label;
  return `<span class="avatar${size}" style="--av:${a.hue}" title="${esc(title)}" role="img" aria-label="${esc(title)}">${esc(a.initials)}</span>`;
}

/* ===== Select values ===== */

// `<wa-option value>` may not contain spaces (they delimit multi-select values),
// but phases like "In Development" do. Encode on the way in, decode on the way out.
export const optionValue = (value: string) => encodeURIComponent(value);
export const fromOptionValue = (value: string) => decodeURIComponent(value);

/* ===== Choice chips ===== */

export type Choice = { value: string; label: string; icon?: string };

/**
 * The options of a `<wa-radio-group class="choice">`: one pill per option,
 * the picked one in ink (DESIGN.md "ชิปเลือก"). The group keeps its usual
 * `value` and `change` event, so forms read it like any other control.
 */
export function choiceChips(choices: Choice[]): string {
  return choices
    .map(
      (c) =>
        `<wa-radio appearance="button" value="${esc(c.value)}">${c.icon ? `<wa-icon name="${esc(c.icon)}"></wa-icon> ` : ""}${esc(c.label)}</wa-radio>`,
    )
    .join("");
}

/* ===== Toast ===== */

type ToastVariant = "neutral" | "success" | "warning" | "danger" | "brand";

export function toast(message: string, variant: ToastVariant = "neutral") {
  const stack = document.querySelector("wa-toast");
  void stack?.create(message, { variant, duration: 3000 });
}

/* ===== Confirm / prompt (instead of the browser's confirm() and prompt()) ===== */

type AskOptions = { confirmLabel: string; danger?: boolean; input?: { label: string; placeholder?: string } };

/**
 * Ask in a kit dialog. Resolves to the typed text (or "" without `input`) when
 * confirmed, null when cancelled (Esc, ✕, ยกเลิก). Enter confirms.
 */
export function ask(message: string, opts: AskOptions): Promise<string | null> {
  const dialog = document.createElement("wa-dialog") as HTMLElement & { open: boolean };
  dialog.setAttribute("label", opts.input ? message : "ยืนยัน");
  dialog.style.setProperty("--width", "440px");
  dialog.innerHTML = `
    <form class="form">
      ${opts.input ? `<wa-input name="value" label="${esc(opts.input.label)}" placeholder="${esc(opts.input.placeholder ?? "")}" required autofocus></wa-input>` : `<p>${esc(message)}</p>`}
    </form>
    <wa-button slot="footer" appearance="outlined" data-dialog="close">ยกเลิก</wa-button>
    <wa-button slot="footer" variant="${opts.danger ? "danger" : "brand"}" data-ask-ok ${opts.input ? "" : "autofocus"}>${esc(opts.confirmLabel)}</wa-button>`;
  document.body.append(dialog);
  const form = dialog.querySelector("form")!;
  const input = dialog.querySelector("wa-input") as (HTMLElement & { value: string }) | null;
  return new Promise((resolve) => {
    let answer: string | null = null;
    const confirm = () => {
      if (input && !input.value.trim()) return input.focus();
      answer = input ? input.value.trim() : "";
      dialog.open = false;
    };
    form.addEventListener("submit", (e) => (e.preventDefault(), confirm()));
    dialog.querySelector("[data-ask-ok]")!.addEventListener("click", confirm);
    dialog.addEventListener("wa-after-hide", (e) => {
      if (e.target !== dialog) return;
      dialog.remove();
      resolve(answer);
    });
    requestAnimationFrame(() => (dialog.open = true));
  });
}

/* ===== Theme ===== */

const THEME_KEY = "devboard-theme";

export function isDark() {
  return document.documentElement.classList.contains("wa-dark");
}

export function toggleTheme() {
  const dark = !isDark();
  document.documentElement.classList.toggle("wa-dark", dark);
  document.documentElement.classList.toggle("wa-light", !dark);
  localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
}
