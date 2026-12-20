# 02: หน้า Sprint — Sprint Board / Current Sprint / UAT Release / Agent Queue

**What to build:** หน้า "Sprint" ใน nav ตาม spec (Web Awesome, ธีม DESIGN.md) และแก้ช่องใหม่ใน drawer ของ Ticket

Spec: `../spec.md`

**Blocked by:** 01

**Status:** done

- [x] Sprint Board: คอลัมน์ Backlog → done, เรียง priority → severity → ref, done 20 ใบ + ดูทั้งหมด, ตัวกรอง Sprint / ระบบ / Type / Assignee
- [x] Current Sprint + จัดการ Sprint (สร้าง เริ่ม ปิดพร้อมเลือกปลายทาง)
- [x] UAT Release: ตารางจัดกลุ่มตามรอบ + รอบ Prod + ย้ายหลายใบไปรอบอื่น
- [x] Agent Queue: queued ตาม Assignee
- [x] Drawer: แก้ช่องใหม่, "รอบใหม่วันนี้", ป้าย "Assignee"; ฟอร์มเพิ่ม Ticket เลือก Backlog / Ready

## Comments

### 2026-12-20 — implementer (branch `feat/sprint-board-02`)

สร้างแล้ว: `bun test` 552 pass · `bun run typecheck` ผ่าน · `bun run build` ผ่าน (หลัง merge `feat/sprint-board` แล้ว)

- **Board Core + REST**: `GET /api/tickets?project=&sprint=&type=&assignee=` → `{ tickets }` Ticket ทุกระบบเรียงตามลำดับบอร์ด (priority → severity Critical ก่อน ไม่มีท้ายสุด → ref) · `sprint` = id | ชื่อ | `current` (ไม่มี Sprint ปัจจุบัน = รายการว่าง) | `none` · `type` = Type | `none` (Type อื่น = 400) · `assignee` = ชื่อเต็มไม่สนตัวพิมพ์ | `none` (คนชื่อ "none" ใช้ตัวกรองนี้ไม่ได้) · ระบบ / Sprint ที่ไม่มี = 404 — `listBoardTickets` ใน `src/core/board.ts`, `tickets.listAll` ใน `src/core/tickets.ts`, `compareBoardOrder` ใน `src/core/domain.ts` · test `test/sprint-board.test.ts` (รวม unit test ของ `nextRelease()`)
- **หน้า Sprint** (`public/sprint.ts`, เมนู "Sprint" ใน `public/nav.ts`): `#/sprint` Sprint Board · `#/sprint/current` · `#/sprint/uat` · `#/sprint/queue` ตัวกรอง Sprint / ระบบ / Type / Assignee อยู่ใน `?query` ใช้ร่วมทุกแท็บ (Current Sprint ไม่มีตัวกรอง Sprint) หน้าเว็บไม่กรอง / เรียงเอง ส่งตัวกรองไปที่ `GET /api/tickets`
  - Sprint Board: 7 คอลัมน์ Backlog (draft) → done · done แสดง 20 ใบที่ถึง done ล่าสุด + "ดูทั้งหมด" · ลากใช้กฎเดิมของหน้าระบบ (Ready → กำลังทำ = หยิบ, ห้ามถ้าถูกบล็อก; อื่น ๆ PATCH status) ใช้ `data-sprint-drop` แยกจาก `data-drop-status` ของหน้าระบบ
  - Current Sprint: บอร์ดเดียวกันกรอง `sprint=current` + รายการ Sprint ที่ยังไม่ปิด: สร้าง (เว้นชื่อ = ชื่อเริ่มต้นของบอร์ด) แก้ชื่อ / วันที่ เริ่ม (เมื่อไม่มี active) ปิด (dialog เลือก Sprint ปลายทางหรือ "ถอดออกจาก Sprint" → `moveTo`)
  - UAT Release: ตารางต่อรอบ ใหม่สุดบน (วันที่ แล้ว N) เลือกทีละใบหรือทั้งรอบ → "ย้ายไปรอบ…" (`POST /api/uat-releases/move`) มีปุ่ม "รอบใหม่วันนี้" และรอบล่าสุด 4 รอบ เว้นว่าง = ถอดรอบ UAT
  - Agent Queue: ลำดับจาก `GET /api/queue` (queued) ตัดด้วยผลของ `GET /api/tickets` ตามตัวกรอง จัดกลุ่มตาม Assignee ("ไม่มี Assignee" ท้ายสุด) ใบที่ถูกบล็อกท้ายกลุ่ม
- **Drawer** (`public/drawer.ts`, แท็บข้อมูล): ป้าย "ผู้ทำ" → "Assignee" · แก้ Sprint (Sprint ที่ปิดแล้วไม่อยู่ในตัวเลือก ยกเว้นของ Ticket เอง), Type, Severity (เลือก "ไม่มี" = null), รอบ UAT / รอบ Prod (ว่าง = null) + ปุ่ม "รอบใหม่วันนี้" ใช้ `nextRelease(kind, วันนี้ของเครื่อง, รอบที่มีทั้งบอร์ด)`
- **ฟอร์มเพิ่ม Ticket** (หน้าระบบ, `public/project.ts` + `public/app.ts`): เลือก Ready (queued, ค่าเริ่มต้น) / Backlog (draft) · test `test/sprint-page.test.ts`

ตรวจในเบราว์เซอร์ (HOME ชั่วคราว + `bun run seed`, port 4599): ทั้ง 4 แท็บ render ไม่มี console error, drawer แก้ช่องใหม่ + "รอบใหม่วันนี้" บันทึกจริง, ย้ายรอบ UAT ผ่าน dialog, ลากการ์ด Backlog → Ready, เพิ่ม Ticket เข้า Backlog ได้ draft
ยังไม่ได้ตรวจในเบราว์เซอร์: ปิด Sprint ผ่าน dialog, ธีมสว่าง, จอแคบ / มือถือ, live update จาก Agent ขณะเปิดหน้า Sprint

