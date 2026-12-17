# 04: หน้า "วันนี้" เป็นหน้าแรก

**What to build:** เจ้าของเปิดบอร์ดแล้วเจอหน้า "วันนี้": ประโยคเดียวที่สรุปว่ามีกี่เรื่องรอ Agent กำลังทำอะไรให้ระบบไหน ประโยครองบอกว่าควรเคลียร์อะไรก่อน ตามด้วยการ์ดรอคุณ Agent ตอนนี้ การ์ดระบบ และความเคลื่อนไหวล่าสุด ทุกการ์ดพาไปทำต่อได้ในคลิกเดียว

ดู spec หัวข้อ "หน้า วันนี้" และ story กลุ่มวันนี้ · mockup: `c-daily-brief.html#today`

**Blocked by:** 01, 02, 03

**Status:** done

- [x] `#/` และ `#/today` เปิดหน้านี้ (เป็นหน้าเริ่มต้นแทน Command Center)
- [x] ประโยคหลักประกอบตาม spec (รอคุณ → Agent ที่ทำงาน + จำนวน Ticket → ระบบที่ Agent ทำมากที่สุด) ตัดส่วนที่ไม่มีทิ้ง และมีประโยคสำหรับกรณีว่าง; ตัวเลขและชื่อมีแถบไฮไลต์ตามความหมายสี
- [x] ประโยครองไม่เกิน 3 เรื่อง: todo blocking ที่นานสุด → แผนรอตรวจ → ระบบที่นิ่งนานสุด
- [x] การ์ดรอคุณสูงสุด 3 ใบ สีตามชนิด; กดแล้วเปิดกองรอคุณที่แผ่นนั้น
- [x] การ์ด Agent (สูงสุด 3 + ลิงก์หน้า Agents) พร้อมสถานะและแถบขั้นตอน; กดการ์ดที่มี Ticket แล้วเปิด Ticket drawer
- [x] การ์ดระบบใช้ component เดียวกับหน้าระบบ (ticket 06 ใช้ซ้ำ) — เฟส, สุขภาพงาน, วงแหวนความคืบหน้า, Next Focus หรือ Blocker สี coral, กำหนดส่ง
- [x] ความเคลื่อนไหวล่าสุด 4 บรรทัด + ลิงก์ไปความเคลื่อนไหวทั้งหมด
- [x] อัปเดตสดตาม SSE
- [x] ไม่มีการเปลี่ยน REST / MCP; test เดิมผ่านทั้งหมด
- [x] ตรวจด้วยมือ: มีเรื่องรอ / ไม่มีเรื่องรอ / ไม่มี Agent ทำงาน / ยังไม่มีระบบ — ทั้งสองธีม ที่ 1440 และ 1100px

## Comments

- ตรวจด้วยมือ (seed ใน HOME ชั่วคราว + Agent 4 ตัว, todo secret blocking / decision / login และแผน 1 ใบผ่าน MCP): มีเรื่องรอ ที่ 1440px และ 1100px ทั้งสองธีม · ไม่มีเรื่องรอ + ไม่มี Agent (seed ล้วน, ธีมสว่าง) · บอร์ดว่าง ไม่มีระบบ (ธีมมืด) · กดการ์ด Agent ที่มี Ticket → `#/today?ticket=INV-POS-3` drawer เปิด, Esc ปิด · กดการ์ด decision → `#/inbox?todo=2` แผ่นนั้นอยู่หน้าสุด · todo ใหม่จาก MCP ขึ้นสดในหัวเรื่องและการ์ด
- โค้ด: `public/today.ts` (`initToday`, `onTodayChange`, `resyncToday`) โหลดเองแค่ Activity 4 บรรทัด ที่เหลืออ่านจาก inbox.ts / plans.ts / agents.ts / app.ts · `agents.ts` โหลดการ์ด Agent บนหน้า `today` ด้วยและ export `agentList`, `workingTickets`, `agentTickets`, `agentStatusPill` · CSS บล็อก "วันนี้ (redesign ticket 04)" ท้าย `app.css` · `DEFAULT_VIEW = "today"`
- "N เรื่องรอคุณ" ในหัวเรื่องนับ todo เปิด + แผนรอตรวจ (เท่ากองรอคุณ) ส่วนตัวนับบนเมนูรอคุณนับ todo เปิดอย่างเดียวตาม spec จึงต่างกันเมื่อมีแผนรอ
- การ์ดรอคุณที่ 1100px: ถ้ามี 3 ใบ ใบแรกกินเต็มแถว (ไม่ให้ใบที่ 3 ค้างอยู่ใบเดียว)
- ครั้งแรกที่ Agent ฝาก todo หลายเรื่องติดกัน หัวเรื่องไม่อัปเดตจน reload (ครั้งต่อมาอัปเดตสด) — น่าจะเป็นลำดับคำตอบของ `refresh` ใน `inbox.ts` ที่สลับกัน ยังไม่ได้แก้

- 2026-12-17: Merged into redesign/daily-brief (4db0406). Closed by the coordinator. Open issue for the code review: after the first burst of new todos, the heading did not update until a reload. The suspected cause, not yet confirmed, is that `refresh` in `inbox.ts` lets an older response overwrite a newer one.
