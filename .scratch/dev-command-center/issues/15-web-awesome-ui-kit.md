# 15: ย้ายหน้าเว็บมาใช้ Web Awesome

**What to build:** หน้าเว็บทุกหน้าที่มีอยู่ใช้ component จาก Web Awesome แทนปุ่ม / dialog / input / tab / badge ที่เขียนเอง หน้าตาและพฤติกรรมเหมือนเดิม (ตาม mockup `board.html` และ `DESIGN.md`) แต่ component สม่ำเสมอ ใช้คีย์บอร์ดได้ และ ticket ถัดไปหยิบ component มาใช้ได้ทันที ทำงาน offline ได้เพราะ kit ถูก bundle ไว้ในตัว (ดู ADR-0004)

เป็น prefactor: ทำหลัง ticket ที่กำลังแก้หน้าเว็บอยู่ merge แล้ว เพื่อย้ายครั้งเดียวโดยไม่ชนกัน และก่อน ticket UI ที่ยังไม่เริ่ม (04, 05, 10)

**Blocked by:** 02 — Tickets ของระบบ + หน้าระบบ, 03 — Agent + MCP endpoint + Activity

(2026-12-16: เจ้าของให้เริ่มทันที ไม่รอ 06 / 08 — หน้าเว็บของ 06, 08, 13 ที่ merge ตามมาให้ ticket นี้ย้ายด้วยตอน merge integration tip)

**Status:** ready-for-agent

- [ ] Web Awesome ถูกติดตั้งเป็น dependency และ bundle ด้วย Bun เฉพาะ component ที่ใช้ — ไม่มีการโหลดจาก CDN (เปิดบอร์ดตอนไม่มีเน็ตแล้ว component แสดงครบ)
- [ ] ธีมของ kit ผูกกับ design tokens ใน `DESIGN.md`: สี brand, พื้นหลัง, ขอบ, radius (การ์ด 12px / ปุ่ม 8px / pill 9999px), ฟอนต์ Inter + IBM Plex Sans Thai และโหมดมืดสลับได้เหมือนเดิม
- [ ] ปุ่มหลักสีน้ำเงินเหลือปุ่มเดียวต่อหน้า ปุ่มอื่นเป็น variant รอง ตาม `DESIGN.md`
- [ ] ย้ายทุกหน้าที่มีอยู่: Command Center (การ์ดระบบ, ตัวเลขสรุป, tab มุมมอง, ฟอร์มเพิ่มระบบ), หน้าระบบ (ส่วนหัว, เลือกเฟส/สุขภาพ, บอร์ด Tickets, dialog รายละเอียด Ticket), Agents (การ์ด Agent, dialog เชื่อมต่อ 3 ขั้น, rotate / revoke), Activity, รอคุณ และ toast ของอัปเดตสด
- [ ] ป้ายสถานะ (เฟส, สุขภาพงาน, สถานะ Ticket, PR, todo) ใช้ badge / tag ของ kit โดยสียังตามชุดสีเดิม
- [ ] CSS ที่เขียนเองเหลือเฉพาะ layout และส่วนที่ kit ไม่มี (บอร์ดลากวาง, แถบขั้นตอน, การ์ดระบบ) — ลบ CSS ของ component ที่ถูกแทนแล้ว
- [ ] ลากวาง Ticket, routing แบบ hash และการกด Back ยังทำงานเหมือนเดิม
- [ ] dialog และฟอร์มใช้คีย์บอร์ดได้ (Tab / Esc / Enter) และมี label สำหรับ screen reader
- [ ] `bun test` และ `bun run typecheck` ผ่าน; binary ที่ compile (ticket 12) ยังแสดงหน้าเว็บครบ
- [ ] `AGENTS.md` ระบุว่า component ใหม่ต้องใช้ Web Awesome
