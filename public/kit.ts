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
  // Ticket panel property rows
  "circle-dot": '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2" fill="currentColor"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  "git-pull-request": '<circle cx="6" cy="6" r="2"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/><path d="M6 8v8M18 16V9a2 2 0 0 0-2-2h-4M14 5l-2 2 2 2"/>',
  "align-left": '<path d="M4 6h16M4 12h10M4 18h14"/>',
  paperclip: '<path d="m20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7"/>',
};

const svg = (body: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`,
  )}`;

registerIconLibrary("default", {
  resolver: (name: string) => (ICONS[name] ? svg(ICONS[name]) : ""),
});

/* ===== Status pills: one colour set for statuses everywhere ===== */

export type Tone = "success" | "warning" | "danger" | "brand" | "neutral" | "draft";

/**
 * A status pill (เฟส, สุขภาพงาน, สถานะ Ticket, PR, todo …) in the board's
 * colour set, as a kit `<wa-tag>`. `draft` is the board's own purple on
 * `neutral`. (`<wa-badge>` is a live region; keep it for counts that change.)
 */
export function pill(tone: Tone, label: string, opts: { dot?: boolean; title?: string } = {}): string {
  const variant = tone === "draft" ? "neutral" : tone;
  const cls = tone === "draft" ? "pill tone-draft" : "pill";
  const title = opts.title ? ` title="${esc(opts.title)}"` : "";
  const dot = opts.dot ? '<span class="dot" aria-hidden="true"></span>' : "";
  return `<wa-tag variant="${variant}" appearance="filled" size="s" pill class="${cls}"${title}>${dot}${esc(label)}</wa-tag>`;
}

/** A count that changes (tab badges): `<wa-badge>` announces updates politely. */
export function countBadge(tone: Exclude<Tone, "draft">, count: number): string {
  return `<wa-badge variant="${tone}" appearance="filled" pill>${count}</wa-badge>`;
}

/* ===== Select values ===== */

// `<wa-option value>` may not contain spaces (they delimit multi-select values),
// but phases like "In Development" do. Encode on the way in, decode on the way out.
export const optionValue = (value: string) => encodeURIComponent(value);
export const fromOptionValue = (value: string) => decodeURIComponent(value);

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
