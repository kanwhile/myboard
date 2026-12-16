# 15: ย้ายหน้าเว็บมาใช้ Web Awesome

**What to build:** หน้าเว็บทุกหน้าที่มีอยู่ใช้ component จาก Web Awesome แทนปุ่ม / dialog / input / tab / badge ที่เขียนเอง หน้าตาและพฤติกรรมเหมือนเดิม (ตาม mockup `board.html` และ `DESIGN.md`) แต่ component สม่ำเสมอ ใช้คีย์บอร์ดได้ และ ticket ถัดไปหยิบ component มาใช้ได้ทันที ทำงาน offline ได้เพราะ kit ถูก bundle ไว้ในตัว (ดู ADR-0004)

เป็น prefactor: ทำหลัง ticket ที่กำลังแก้หน้าเว็บอยู่ merge แล้ว เพื่อย้ายครั้งเดียวโดยไม่ชนกัน และก่อน ticket UI ที่ยังไม่เริ่ม (04, 05, 10)

**Blocked by:** 02 — Tickets ของระบบ + หน้าระบบ, 03 — Agent + MCP endpoint + Activity

(2026-12-16: เจ้าของให้เริ่มทันที ไม่รอ 06 / 08 — หน้าเว็บของ 06, 08, 13 ที่ merge ตามมาให้ ticket นี้ย้ายด้วยตอน merge integration tip)

**Status:** done

- [x] Web Awesome ถูกติดตั้งเป็น dependency และ bundle ด้วย Bun เฉพาะ component ที่ใช้ — ไม่มีการโหลดจาก CDN (เปิดบอร์ดตอนไม่มีเน็ตแล้ว component แสดงครบ)
- [x] ธีมของ kit ผูกกับ design tokens ใน `DESIGN.md`: สี brand, พื้นหลัง, ขอบ, radius (การ์ด 12px / ปุ่ม 8px / pill 9999px), ฟอนต์ Inter + IBM Plex Sans Thai และโหมดมืดสลับได้เหมือนเดิม
- [x] ปุ่มหลักสีน้ำเงินเหลือปุ่มเดียวต่อหน้า ปุ่มอื่นเป็น variant รอง ตาม `DESIGN.md`
- [x] ย้ายทุกหน้าที่มีอยู่: Command Center (การ์ดระบบ, ตัวเลขสรุป, tab มุมมอง, ฟอร์มเพิ่มระบบ), หน้าระบบ (ส่วนหัว, เลือกเฟส/สุขภาพ, บอร์ด Tickets, dialog รายละเอียด Ticket), Agents (การ์ด Agent, dialog เชื่อมต่อ 3 ขั้น, rotate / revoke), Activity, รอคุณ และ toast ของอัปเดตสด
- [x] ป้ายสถานะ (เฟส, สุขภาพงาน, สถานะ Ticket, PR, todo) ใช้ badge / tag ของ kit โดยสียังตามชุดสีเดิม
- [x] CSS ที่เขียนเองเหลือเฉพาะ layout และส่วนที่ kit ไม่มี (บอร์ดลากวาง, แถบขั้นตอน, การ์ดระบบ) — ลบ CSS ของ component ที่ถูกแทนแล้ว
- [x] ลากวาง Ticket, routing แบบ hash และการกด Back ยังทำงานเหมือนเดิม
- [x] dialog และฟอร์มใช้คีย์บอร์ดได้ (Tab / Esc / Enter) และมี label สำหรับ screen reader
- [x] `bun test` และ `bun run typecheck` ผ่าน; binary ที่ compile (ticket 12) ยังแสดงหน้าเว็บครบ
- [x] `AGENTS.md` ระบุว่า component ใหม่ต้องใช้ Web Awesome

## Comments

- 2026-12-16 — Implemented. `@awesome.me/webawesome` 3.16.0 is bundled by Bun through the page's HTML import, so the compiled binary carries it and works offline. The kit's default icon library (Font Awesome CDN) is replaced with a few local SVG data URIs. The theme is in `public/theme.css`: `--wa-*` tokens bound to DESIGN.md (Notion Blue brand, warm canvas with white surfaces, radius 8/12/4/9999, Inter + IBM Plex Sans Thai, 14px base). Dark mode is `.wa-dark` on `<html>`, still saved as `devboard-theme`. Every page was migrated, including 06 (รอคุณ, ต้องโฟกัส, summary numbers, card chip, todo box), 08 (live dot, live-update toasts) and 13. The connect dialog uses `agentInstructions()` and shows Codex `http_headers`. `confirm()` / `prompt()` became kit dialogs. `live.ts`'s render guard now treats `wa-input` / `wa-textarea` / `wa-select` as fields being typed in. `app.css` keeps only layout and the parts the kit lacks: ระบบ cards, Kanban drag-and-drop, the connect steps bar, milestones and todo rows. Tests: `test/page.test.ts` (2, over HTTP: every script and stylesheet comes from the board, no CDN host, the bundle has the components and theme tokens) and a smoke test that the compiled binary serves the kit. Checked in a real browser in light and dark: Tab / Enter / Esc in every dialog, drag-and-drop, hash routing, Back, the Inbox actions, and the binary page with no outside requests.
  - **How new UI uses the kit (04, 05, 10):** import from `public/kit.ts`, which is the only place that imports components. If a component is missing, add its `import "@awesome.me/webawesome/dist/components/<name>/<name>.js"` there; only imported components are bundled. Write markup as `<wa-*>` in the template strings. Use `pill(tone, label)` for status labels (`wa-tag` in the board's colour set; tones are `success` · `warning` · `danger` · `brand` · `neutral` · `draft`). Use `countBadge()` only for counts that change, because `wa-badge` is a live region. Use `toast(msg, variant)` for notices and `await ask(msg, { confirmLabel, danger?, input? })` for confirm / prompt. Use one `variant="brand"` (accent) button per screen; secondary actions use `appearance="outlined"` and ghost actions `variant="brand" appearance="filled"`. Every control needs a `label`; when it should not show, add `class="sr-label"`. `<wa-option value>` cannot contain spaces or be empty, so wrap values with `optionValue()` / `fromOptionValue()` and use a sentinel such as `__all` for "all". Kit events bubble (`change`, `input`, `wa-tab-show`, `wa-after-hide` …), so delegated listeners keep working. Check `e.target === dialog` on `wa-after-hide`, because a select inside a dialog fires the same events. Open dialogs with `el.open = true`, and use `autofocus` for first focus. Colours come from `--wa-color-*` / board tokens in `theme.css`, never hex in `app.css`.
- 2026-12-16 — Code review fixes. Removed the last raw controls the review found: the connect dialog's kind picker is a `wa-radio-group` (`radio` / `radio-group` imported in `public/kit.ts`) and the ระบบ page milestones are `wa-button appearance="plain"`. The pick-task step bar's segments stay hand-written CSS (the kit has no segmented progress). The page shares one `api()` and one `esc()` from `public/format.ts`.
