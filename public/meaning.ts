import type { CiState, Health } from "../src/core/domain.ts";
import type { NoteKind } from "../src/core/note-domain.ts";

/**
 * What each colour means (DESIGN.md "What each colour means"), in one place.
 * Pages pick a colour by what a thing is, never by a hand-written ternary.
 * No DOM here: kit.ts re-exports these, and tests import them directly.
 */

/**
 * Kit variants plus the board's own hues. With the Daily Brief theme the kit
 * variants carry DESIGN.md's colours: success = mint, warning = sun,
 * danger = coral, brand = the primary blue, neutral = ink on sunk paper.
 * `draft` = lilac, `sky` = sky, `ink` = solid ink (drawn on `neutral`).
 */
export type Tone = "success" | "warning" | "danger" | "brand" | "neutral" | "draft" | "sky" | "ink";

/**
 * What a colour means. Pick a pill by meaning with `meaningPill` (kit.ts), so
 * the same thing has the same colour on every page.
 */
export const MEANING = {
  /** An Agent is stopped waiting on the owner */
  waiting: "danger",
  blocked: "danger",
  atRisk: "warning",
  /** The current step / the ระบบ named in a heading */
  current: "warning",
  /** An idea note */
  idea: "warning",
  onTrack: "success",
  done: "success",
  working: "success",
  /** A lesson note */
  lesson: "success",
  plan: "draft",
  draft: "draft",
  decision: "draft",
  login: "sky",
  reference: "sky",
  idle: "neutral",
} as const satisfies Record<string, Tone>;
export type Meaning = keyof typeof MEANING;

/** A note kind's colour: decision lilac, lesson mint, idea sun, reference sky, general plain. */
export const NOTE_KIND_MEANING: Record<NoteKind, Meaning> = {
  decision: "decision",
  lesson: "lesson",
  idea: "idea",
  reference: "reference",
  general: "idle",
};

/** The DESIGN.md hue each tone paints with: the name of a `.hue-*` class in app.css. */
const TONE_HUE = {
  success: "mint",
  warning: "sun",
  danger: "coral",
  brand: "blue",
  neutral: "plain",
  draft: "lilac",
  sky: "sky",
  ink: "ink",
} as const satisfies Record<Tone, string>;
export type Hue = (typeof TONE_HUE)[Tone];

/** The hue of a meaning (`idea` → `sun`), for cards and bars coloured by it. */
export function meaningHue<M extends Meaning>(m: M): (typeof TONE_HUE)[(typeof MEANING)[M]] {
  return TONE_HUE[MEANING[m]];
}

/* ===== CI of a PR ===== */

/** What the CI of a PR means: passed mint, failed coral, still running sun, no checks plain. */
export const CI_MEANING = {
  pass: "done",
  fail: "blocked",
  pending: "current",
  none: "idle",
} as const satisfies Record<CiState, Meaning>;

export const CI_LABEL: Record<CiState, string> = {
  pass: "CI ผ่าน",
  fail: "CI ไม่ผ่าน",
  pending: "CI กำลังรัน",
  none: "ไม่มี CI",
};

/* ===== สุขภาพงาน ===== */

/** What a สุขภาพงาน means, worst first: the order ระบบ are listed in. */
export const HEALTH_MEANING = {
  Blocked: "blocked",
  "At Risk": "atRisk",
  "On Track": "onTrack",
} as const satisfies Record<Health, Meaning>;

/**
 * The accent hue of a สุขภาพงาน: coral, sun or mint. The CSS classes
 * `.hue-coral`, `.hue-sun` and `.hue-mint` in app.css set `--hue`,
 * `--hue-soft` and `--hue-ink` from it.
 */
export function healthHue(h: Health) {
  return meaningHue(HEALTH_MEANING[h]);
}

const HEALTH_RANK = Object.keys(HEALTH_MEANING) as Health[];

/** Sort order: Blocked first, then At Risk, then On Track. */
export function byHealth(a: { health: Health }, b: { health: Health }): number {
  return HEALTH_RANK.indexOf(a.health) - HEALTH_RANK.indexOf(b.health);
}
