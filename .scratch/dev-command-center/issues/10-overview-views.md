# 10: มุมมองภาพรวมอื่น ๆ

**What to build:** นอกจาก Command Center ฉันมีมุมมอง: **Attention Needed** (ระบบ Blocked, At Risk, นิ่งเกิน 7 วัน พร้อมปุ่ม Check-in วันนี้ / ปลดล็อกเป็น On Track), **Phase Pipeline** (Kanban ตามเฟส ลากหรือกด ◀ ▶), **Roadmap Timeline** (แถบระบบตามวันเริ่ม–กำหนดส่ง มีเส้นวันนี้), **มุมมองตาราง** และค้นหา + กรองตามเฟส สุขภาพงาน และนิ่งเกิน 7 วัน ตัวเลขสรุปด้านบนคลิกแล้วไปมุมมองที่เกี่ยวข้อง

**Blocked by:** 02 — Tickets ของระบบ + หน้าระบบ, 15 — ย้ายหน้าเว็บมาใช้ Web Awesome

**Status:** done

- [x] Attention Needed แสดงระบบตามกฎ Blocked / At Risk / นิ่ง ≥ 7 วัน พร้อมเหตุผล; ticket 06 และ 07 เพิ่มเงื่อนไข Agent รอคุณ และหยุดเพราะโควตา
- [x] Check-in วันนี้ อัปเดตเวลาล่าสุด; ปลดล็อก ล้าง Blocker และตั้ง On Track
- [x] Phase Pipeline ลากหรือกด ◀ ▶ เปลี่ยนเฟสได้และบันทึก Activity
- [x] Roadmap แสดงทุกระบบตามวันเริ่ม–กำหนดส่ง, % และเส้นวันนี้
- [x] สลับการ์ด / ตาราง; ตารางมีคอลัมน์ งานย่อย / ความคืบหน้า
- [x] ค้นหาด้วยชื่อ รหัส ข้อความ Blocker และกรองเฟส / สุขภาพงาน / นิ่งเกิน 7 วัน
- [x] ตัวเลขสรุปด้านบนคลิกแล้วไปมุมมองที่เกี่ยวข้อง
- [x] test ครอบกฎ Attention และการกรองที่ REST คืนให้

## Comments

- 2026-12-16 — Implemented. **Board Core:** `matchesFilter(project, { q, phase, health, stale })` in `src/core/domain.ts` is the one search + filter rule. Search matches name, code or Blocker text and ignores case. The page uses the same function on live state. `board.listProjects(filter)` and `attention.list(filter)` use it too. `parseProjectFilter` reads `?q=&phase=&health=&stale=1` and rejects an unknown phase or health with 400. `board.checkIn(code)` refreshes `updatedAt` and logs "บันทึก Check-in วันนี้". `board.unblock(code)` clears the Blocker, sets On Track, refreshes `updatedAt` and logs "ปลดล็อกเป็น On Track · เคลียร์ Blocker แล้ว". Both push `project.updated`. **REST:** `GET /api/projects?…` and `GET /api/attention?…` take the filters. New routes: `POST /api/projects/:code/checkin` and `POST /api/projects/:code/unblock`. A Pipeline move uses the existing `PATCH` with `{ phase }`, which already logs "เปลี่ยนเฟสเป็น …". **Page:** `public/overview.ts` holds the 5-number strip, the filter bar, the card / table toggle (saved as `devboard-layout`), Phase Pipeline, the full Attention Needed page and Roadmap. Each number links to its view: ทั้งหมด and Live go to Command Center (Live also sets the phase filter), กำลังพัฒนา goes to Pipeline, ต้องโฟกัส to Attention, รอคุณ to Inbox. Pipeline moves a ระบบ by drag, by ◀ ▶, or by ← → on a focused card. Roadmap runs each bar from `startDate` (or `createdAt`) to `targetDate`. A bar without a target date is drawn dashed up to today. Bars show the % and a dashed line marks today. A ระบบ past its target date and not Live / On Hold is marked เลยกำหนด. `public/inbox.ts` no longer draws Attention or the number strip; it exports `attentionItems`, `inboxSummary` and `blockingTodo`. Shared helpers moved to `public/format.ts`. Tests: `test/overview.test.ts` (9, over HTTP: search, filters, bad filter values, Check-in, unblock, 404s, live push, Attention with filters, a Pipeline move logged in Activity). I checked every view in a real browser in light and dark: search keeps focus while typing, the stale checkbox and ล้างตัวกรอง work, the numbers route and set filters, ▶ and drag change the phase and log Activity, Check-in and unblock update the badge and numbers live, and clicking a Roadmap row opens the ระบบ.
  - Not covered here: **quotaStop** (07 is not merged). Add it as a reason in `src/core/attention.ts`. The Attention card then needs a "⛽ ใส่กลับเข้าคิว" button in `attentionCard` (`public/overview.ts`).
  - Follow-ups: filters live only in page memory and are not in the URL hash, so a reload clears them. The table has no column sorting.
- 2026-12-16 — Ticket 07 added the quotaStop part of Attention: reason `หยุดเพราะโควตา n ใบ`, `quotaStopped: string[]` on each item, and a "⛽ ใส่ REF กลับเข้าคิว" button in `attentionCard` (calls `POST /api/tickets/:ref/requeue`).
- 2026-12-16 — Code review fixes. Overview filters live in the URL hash: `#/overview?phase=…&health=…&q=…&stale=1` (also on Phase Pipeline / ต้องโฟกัส / Roadmap). Reload, Back and a shared link keep them; switching between these views carries them along. Written with `history.replaceState`, so no extra history entries. Checked in a browser.
