# 04: หน้าเว็บแสดง "ทดสอบบน staging"

**What to build:** หน้าคิวมีคอลัมน์ "ทดสอบบน staging" ระหว่าง "รีวิว" กับ "เสร็จ" การ์ดในคอลัมน์นั้นมีลิงก์ staging และเลข PR ให้กดไปทดสอบได้ และหน้า Ticket แสดงวิธีทดสอบบน staging

Spec: `../spec.md` (user stories 17–19)

**Blocked by:** 01 — PR merge แล้วไปทดสอบบน staging ก่อน done

**Status:** done

- [x] คอลัมน์ "ทดสอบบน staging" ในหน้าคิว ระหว่าง "รีวิว" กับ "เสร็จ"; ป้ายสถานะใหม่ทุกที่ที่แสดงสถานะ Ticket (pill, ตัวกรอง, ตัวเลือกเปลี่ยนสถานะของเจ้าของ)
- [x] การ์ด Ticket ที่ on-staging แสดงลิงก์ staging ของระบบและเลข PR
- [x] หน้า Ticket แสดงหัวข้อ "วิธีทดสอบบน staging" เหมือนหัวข้ออื่น
- [x] ใช้ Web Awesome และธีมตาม `DESIGN.md` (ADR-0004) — import จาก `public/kit.ts`
- [x] test: `test/page.test.ts`

## Comments

- 2026-12-19 — หน้าระบบ: `COLUMNS` in `public/app.ts` gets `on-staging` between `in-review` and `done` (dot `.status-on-staging`, board grid 5 columns at ≥1280px); the status pill, the owner's status picker (`TICKET_STATUSES`) and the drag target all use `STATUS_LABEL` — there is no other status filter in the page. A card on staging shows its PR pill and `stagingLink()` ("เปิด staging", a link when `links.staging` is http(s), else a pill with the value as title); clicking a link on a card no longer also opens the Ticket. The Ticket dialog shows the same link next to the PR; `## วิธีทดสอบบน staging` shows in its sections like every other heading (`renderSections`, unchanged). คิว tab: `GET /api/queue` has `staging: (Ticket & { staging })[]` (`queue()` in `src/core/tracker.ts`, `QueueView` in `src/core/domain.ts`) and `public/queue.ts` shows a "รอทดสอบบน staging" section (only when non-empty) with PR + staging link and a pointer to the todo in รอคุณ. รอคุณ: the UAT todo (`agent: null`, source `uat`) used to read "คุณเพิ่มเอง" and "pick-task uat"; now `filedBy` says "บอร์ด" for a sourced todo without an Agent, the `pick-task <source>` tag shows only with an Agent, the tick's title is "ติ๊กเมื่อทดสอบบน staging ผ่าน", the changes button reads "ไม่ผ่าน — ขอแก้", and todo details keep their line breaks (`.todo-detail`). `UAT` moved from `src/core/tracker.ts` to `src/core/request-domain.ts` so the page can use it. Tests: `test/tracker.test.ts` ("GET /api/queue lists Tickets on staging …"), `test/page.test.ts` (column order and labels in the bundle).
