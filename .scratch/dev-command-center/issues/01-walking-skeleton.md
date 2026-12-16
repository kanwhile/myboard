# 01: Walking skeleton: server + ระบบ + Command Center

**What to build:** ฉันรัน board server ในเครื่องได้ด้วยคำสั่งเดียว (bind `127.0.0.1` พอร์ต `4545`, เก็บข้อมูลใน SQLite) เปิดเบราว์เซอร์แล้วเห็น Command Center ที่ดึง **ระบบ (Project)** จากฐานข้อมูลจริงมาแสดงเป็นการ์ด และกด "เพิ่มระบบใหม่" ได้ — ระบบที่เพิ่มยังอยู่หลัง restart

Slice นี้วางโครงที่ทุก ticket ต่อยอด: โมดูลแกน (Board Core) ที่ถือกฎโดเมน, REST เป็นตัวแปลงบาง ๆ, หน้าเว็บ static ตาม layout ของ mockup `board.html` และ design tokens ตาม `DESIGN.md`, และชุด test ที่เปิด server กับ SQLite ชั่วคราวแล้วเรียกผ่าน HTTP (seam เดียวของโปรเจกต์)

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [x] server เริ่มด้วยคำสั่งเดียว bind เฉพาะ `127.0.0.1:4545` และเสิร์ฟหน้าเว็บ
- [x] REST สร้าง / อ่านรายการ / อ่านระบบเดียว / แก้ไข ระบบได้ (code ไม่ซ้ำ, ชื่อ, หมวด, เฟส, สุขภาพงาน, Next Focus, Blocker, stack, links, วันเริ่ม/กำหนดส่ง, อัปเดตล่าสุด)
- [x] สร้างระบบด้วย `code` ซ้ำถูกปฏิเสธ
- [x] Command Center แสดงการ์ดระบบจากฐานข้อมูล: รหัส หมวด สุขภาพงาน ชื่อ เฟส Next Focus Blocker กำหนดส่ง อัปเดตล่าสุด และป้าย "นิ่ง n วัน" เมื่อเกิน 7 วัน (ยกเว้น Live / On Hold)
- [x] ปุ่ม "เพิ่มระบบใหม่" สร้างระบบผ่าน REST และการ์ดใหม่ขึ้นทันที
- [x] หน้าตาตาม `DESIGN.md` (พื้นกระดาษอุ่น, การ์ดขาวขอบบาง ไม่มีเงา, ปุ่มหลักน้ำเงินปุ่มเดียว, ป้ายสีเติม) และสลับโทนมืดได้
- [x] routing แบบ hash (`#/overview`) พร้อมที่สำหรับมุมมองอื่น
- [x] ชุด test เปิด server กับ SQLite ชั่วคราว และมี test ครอบการสร้าง/อ่าน/แก้ระบบ + code ซ้ำ
- [x] มี seed ข้อมูลตัวอย่าง (INV-POS, PAY-GW, HR-TIME ฯลฯ) สำหรับ dev

## Comments

- 2026-12-16 — Implemented: `bun start` (127.0.0.1:4545, SQLite at `data/devboard.sqlite` or `$DEVBOARD_DB`), `bun run seed`, `bun test` (13 tests via HTTP + temp SQLite). Board Core `src/core/board.ts`, REST `src/http/rest.ts`, page `public/`. Follow-ups: bundle fonts for offline use (ticket 12); data path moves to the user data folder in ticket 12.
