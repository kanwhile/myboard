# Daily Brief — Style Reference

> warm paper, bigger type, and colour that says what kind of thing you are looking at

**Themes:** light and warm dark (`.wa-dark` on `<html>`, toggled by the header button)
**Mockup:** `.scratch/redesign/c-daily-brief.html` (every page, sub-tab, dialog, the Ticket drawer, and dark mode)
**Where the tokens live:** `public/theme.css`. Shared helpers live in `public/kit.ts` (ADR-0004).

The board reads like a morning brief on warm paper. Each page opens with a sentence that says what matters, and the important words in it sit on bands of colour. Cards are paper on a warm canvas, separated by hairlines, not shadows. Colour is never decoration: coral, sun, mint, lilac, and sky each mean one thing, on every page. One blue marks the primary action. Ink-dark buttons mark the one strong action in the header.

## Colours

Light values come first and dark values second. Both themes define the same token names, and everything else in `theme.css` (kit tokens and the older `app.css` tokens) derives from these.

### Paper and ink

| Token | Light | Dark | Role |
|---|---|---|---|
| `--canvas` | `#f4f1ec` | `#191714` | Page background, answer areas, inputs on paper |
| `--paper` | `#fffdf9` | `#221f1b` | Cards, dialogs, the drawer, the lit menu item |
| `--sunk` | `#efeae2` | `#2a2622` | Menu track, Pipeline columns, quiet pills, progress tracks |
| `--line` | `#e7e1d7` | `#35302a` | Card borders, dividers |
| `--line-2` | `#efeae2` | `#2d2924` | Row separators inside a card |
| `--ink` | `#1f1b16` | `#f1ebe2` | Primary text, ink buttons |
| `--ink-2` | `#6b6258` | `#b3a99c` | Secondary text, serif ledes |
| `--ink-3` | `#a39a8e` | `#7d7468` | Captions, eyebrows, timestamps, placeholders |
| `--on-ink` | `#fffdf9` | `#191714` | Text on an ink fill |

### Primary

| Token | Light | Dark | Role |
|---|---|---|---|
| `--blue` | `#2f6fde` | `#6c9cff` | The one primary action per area (`variant="brand"`), links, focus ring |
| `--blue-soft` | `#e4edfc` | `#22304a` | Soft blue fill (quiet brand buttons, brand pills) |

### Accents

Each accent has a loud fill, a soft fill, and an ink for text on the soft fill.

| Accent | Loud | Soft | Ink | Dark loud · soft · ink |
|---|---|---|---|---|
| coral | `#ff7a59` | `#ffe6de` | `#b8431f` | `#f2795b` · `#3d2620` · `#ff9d82` |
| sun | `#ffc94d` | `#fff3d1` | `#8a5a00` | `#f2bb3f` · `#3a3020` · `#f2c866` |
| mint | `#43b38a` | `#ddf3ea` | `#1f7a57` | `#4fc49a` · `#1f3a30` · `#7fdcb8` |
| lilac | `#8f7cf0` | `#ebe7fd` | `#5a46c9` | `#a493ff` · `#2d2944` · `#c2b6ff` |
| sky | `#5b9be0` | `#e1eefb` | `#2a5f9e` | `#6aa8ea` · `#1f2e40` · `#8cbcf0` |

Tokens follow the pattern `--coral`, `--coral-soft`, and `--coral-ink`. Text on a loud accent fill (a coral card, the sun band of a ระบบ page) uses `--on-accent` (`#1f1b16`) in both themes.

### What each colour means

The meaning is a rule. Use the same colour for the same meaning everywhere, and never use an accent only because it looks nice.

| Colour | Means | Examples |
|---|---|---|
| coral | An Agent waits on you, or something is blocked | The รอคุณ count, a blocking todo card, Blocked health, a Blocker line, a stopped step |
| sun | At risk, the current step, the ระบบ named in a heading, or an idea | At Risk health, the current pick-task step, the ระบบ band, idea notes |
| mint | On track, done, working, or a lesson | On Track health, done steps, an Agent at work, the live dot, lesson notes |
| lilac | A plan, a draft, or a decision | Plans to review, draft Tickets, decision notes |
| sky | A login or a reference | Login todos, reference notes |
| blue | The primary action | "รัน", "อนุมัติทั้งหมดเข้าคิว", links |
| ink | The strongest action in the header, or a command box | "ระบบใหม่", the `/run-task-queue` box |

The kit variants carry the same meaning: `success` is mint, `warning` is sun, `danger` is coral, `brand` is blue, and `neutral` is ink on sunk paper. `pill()` adds `draft` (lilac), `sky`, and `ink`. To pick a pill by meaning instead of by tone, use `meaningPill("waiting", …)` from `kit.ts`. The maps live in `public/meaning.ts`: `MEANING` for every meaning, `NOTE_KIND_MEANING` for note kinds, `HEALTH_MEANING` with `healthHue()` for สุขภาพงาน, and `CI_MEANING` for the CI of a PR (pass mint, fail coral, pending sun, none plain). Use them instead of a ternary of your own.

## Typography

| Family | Token | Use |
|---|---|---|
| Sans: Inter + IBM Plex Sans Thai (bundled in `public/fonts`) | `--font-sans` | All UI: menus, labels, titles, buttons |
| Serif: system stack `"Iowan Old Style", "Source Serif Pro", Charter, Georgia`, then IBM Plex Sans Thai for Thai | `--font-serif` | Reading text: the lede under a heading, Next Focus, Ticket details, note bodies, plan descriptions |
| Mono: `ui-monospace, "SF Mono", Menlo` | `--font-mono` | Refs, codes, branches, commands |

The serif is a system font stack. Do not bundle a new font, and never load one from a CDN (ADR-0002). Thai text has no system serif here, so it falls back to IBM Plex Sans Thai.

| Role | Size | Weight | Notes |
|---|---|---|---|
| Page title (brief) | 42px | 600 | Line height 1.22, letter spacing -0.03em |
| Page title (list pages) | 32px | 600 | `pageHead({ size: "m" })` |
| Lede | 18px | 400 serif | `--ink-2`, max width 700px |
| Section heading | 21px | 600 | Letter spacing -0.015em |
| Card title | 17–20px | 600 | |
| Body | 14px | 400 | Line height 1.55 |
| Eyebrow | 12.5px | 400 | Upper case, letter spacing 0.05em, `--ink-3` |
| Caption | 12px | 400 | |

## Sentence heading

Every page starts with the same three lines. `pageHead()` in `kit.ts` draws them:

1. **Eyebrow**: a small upper-case line with the page name, a count, or the date.
2. **Title**: one sentence built from live data. Wrap the important words with `hl(hue, text)` to put them on a pill-shaped band: coral for what waits on you, mint for what Agents are doing, and sun for a ระบบ name.
3. **Lede**: one serif sentence that says what to do first.

```ts
pageHead({
	eyebrow: "พฤหัสบดี 17 ธันวาคม",
	title: `มี ${hl("coral", "3 เรื่อง")} รอคุณ ส่วน Agent กำลัง ${hl("mint", "ทำ 2 Ticket")}`,
	lede: "Claude Code หยุดรอ token อยู่ 12 นาที เคลียร์เรื่องนี้ก่อน",
});
```

When there is nothing to report, the sentence says so ("ไม่มีอะไรรอคุณ — Agent ทำงานต่อได้หมด"). Never leave a heading empty, and never make one up.

## Shapes

| Shape | Radius | Token |
|---|---|---|
| Pills: buttons, tags, menu items, sub-tabs, highlight bands, counts | 9999px | `--radius-pills` |
| Inputs and inner boxes (Next Focus, command boxes) | 10px | `--radius-inputs` |
| Cards | 16px | `--radius-cards` |
| Feature cards (todo cards, the ระบบ band, Agent cards) | 18–22px | `--radius-feature` (20px) |
| Dialogs | 22px | `--radius-dialog` |
| Small marks (kbd, code chips) | 6px | `--radius-small` |

The old rule "no radius above 12px" no longer applies.

## Shadows

Use a shadow only on things that float above the page: the drawer, dialogs, toasts, and a selected card (`--shadow-float`, `--shadow-modal`). Regular cards sit on the canvas with a 1px `--line` border. The header does not use a shadow. It is see-through (`--canvas` at 86%) with a 12px backdrop blur and a hairline under it.

## Icons, not emoji

- Do not use emoji or emoji-like text symbols (📝, 🔑, ✅, ▶, ↗, ↩) as icons or decoration anywhere in the UI. That covers buttons, labels, pills, toasts, placeholders, and activity lines.
- Use `<wa-icon name="…">` with an icon registered in `public/kit.ts`. The icons are inline SVG data URIs, so nothing leaves the machine. To add one, add its SVG path to `ICONS`.
- Where an icon cannot render, use plain text.
- Emoji inside content that a person or an Agent wrote is left as is.
- `test/page.test.ts` fails if the bundle has an Extended_Pictographic character that the kit does not ship.

## Components

Web Awesome is the UI kit (ADR-0004). Use it for buttons, inputs, selects, dialogs, the drawer, toasts, badges, tab groups, and progress. Restyle it through tokens and `::part`. Write your own CSS only for layout and for what the kit lacks.

| Piece | Where | Notes |
|---|---|---|
| Header | `public/index.html`, `app.css` `.topbar` | Brand, the seven-item menu, the live status, the theme toggle, จดโน้ต (N), and ระบบใหม่ (ink button). Sticky, see-through, and blurred. |
| Menu and sub-tabs | `public/nav.ts`, `app.css` `.menu-seg`, `.subnav` | Kit tab groups restyled as a segmented pill and as pill sub-tabs. |
| Status pill | `pill()`, `meaningPill()` | Soft fill with its ink, 12px, no border. |
| Count | `countBadge()` | `<wa-badge>`, a live region. The รอคุณ count is loud coral, and the others are quiet. |
| Sentence heading | `pageHead()`, `hl()` | See "Sentence heading". |
| pick-task steps | `stepBar()` | Seven segments: done is mint, current is sun, stopped is coral. Use `{ compact: true }` on Agent cards. |
| Avatar | `avatar()` | Initials on the kind's colour. Text is dark in both themes. |
| Ink button | `<wa-button class="ink">` | One per area, at most. |

## Layout

- The content is at most 1440px wide with 24px gutters (`.container`).
- Three-column grids drop to two columns at about 1100px. The header stays on one line at 1100px: the brand name and the จดโน้ต label hide first.
- Below about 900px, the menu wraps to its own row. Narrower screens are out of scope.
- Space between page sections is 28–36px, and the gap inside a card is 10–16px.

## Motion

Hover and state changes take 200ms with ease timing. Cards may lift 2px on hover. Larger motion (a sheet flying off the รอคุณ pile, the drawer sliding in) uses `cubic-bezier(.2, .8, .2, 1)` at about 300–450ms.

## Do and don't

- Do start every page with the sentence heading.
- Do pick colours by meaning, using `meaningPill` or `MEANING`.
- Do use serif only for reading text, never for labels, menus, or buttons.
- Do keep one primary (blue) action per area.
- Don't add shadows to regular cards.
- Don't hard-code colours in page CSS. Use the tokens, so the dark theme keeps working.
- Don't put light text on a loud accent fill. Use `--on-accent`.
- Don't use gradients for decoration. Fills are flat.
