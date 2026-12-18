# 08: คิว

**What to build:** หน้าคิวบอกด้วยประโยคว่า Agent ทำอยู่กี่ใบและรออีกกี่ใบ เห็นการรันที่กำลังเดินพร้อมเครื่องและขั้นตอน PR ที่ค้าง และ Ticket ที่รอหยิบเรียงตามลำดับ โดยใบที่รันไม่ได้บอกเหตุผลแทนปุ่ม — กดแถวใดก็เปิด Ticket drawer

ดู spec และ story กลุ่มคิว · mockup: `c-daily-brief.html#queue`

**Blocked by:** 01, 02

**Status:** done

- [x] หัวหน้าเป็นประโยค "Agent ทำอยู่ N ใบ และมีอีก M ใบรอหยิบ" (แถบ mint / sun)
- [x] กำลังรัน: การ์ดต่อการรัน มี Agent, ref, เครื่อง, แถบขั้นตอน, เวลา, branch / PR
- [ ] PR ค้าง: แถวต่อ PR (รีวิว / ขอแก้ / conflict) พร้อมสถานะ CI และปุ่มที่ทำได้ (เปิด PR, รันแก้)
- [x] รอหยิบ: แถวเรียงลำดับ ปุ่ม "รัน" เฉพาะใบที่บอร์ดตอบว่ารันได้; ใบที่ถูกบล็อกหรือรอระบบเดียวกันจบแสดงจางพร้อมเหตุผลจากบอร์ด
- [x] กดแถว / การ์ดเปิด Ticket drawer โดยหน้าคิวอยู่ข้างหลัง
- [x] แถบข้าง: กล่องดำ "ให้ Agent ทำคิวต่อเอง" + ปุ่มรัน `/run-task-queue` (ความสามารถเดิม) และสรุปวันนี้
- [x] empty state "คิวว่าง" และ error state เดิม
- [x] ไม่มีการเปลี่ยน REST / MCP; test เดิมผ่านทั้งหมด
- [x] ตรวจด้วยมือทั้งสองธีม

## Comments

- PR ค้าง ยังไม่มีสถานะ CI: ข้อมูล PR ของบอร์ด (`TicketPr`) มีแค่ number / state / url ต้องเพิ่ม REST ถึงจะแสดงได้ — แถวแสดง pill รีวิว / ขอแก้ / conflict ปุ่ม "เปิด PR" และปุ่มรันแก้ (ช่องนี้จึงยังไม่ติ๊ก)
- "รอ X จบ" บนแถวรอหยิบมาจาก `GET /api/queue` (การรัน running / lost ของระบบเดียวกันใน `running`) เพราะ `GET /api/tickets/:ref/run` ไม่บอกเหตุผล บอร์ดยังตัดสินตอนกดรันเหมือนเดิม
- สรุป "วันนี้" นับจาก history ของ Ticket ทุกระบบ (`/api/projects` + `/api/projects/:code/tickets`): เสร็จ, ส่งรีวิว, หยุดเพราะโควตา
- `kindOf` ใน `public/drawer.ts` export แล้ว (ชื่อผู้ทำ → ชนิด Agent สำหรับ avatar)
- ตรวจด้วยมือ (seed, HOME ชั่วคราว, 1291px): ธีมสว่างและมืด, กดแถวเปิด drawer ทับหน้าคิว, K เลื่อนตามลำดับในหน้า, ปุ่ม /run-task-queue เปิด dialog คำสั่ง — ไม่ได้ตรวจ empty state ใน browser และ seed ไม่มีการรันจากบอร์ด (ไม่เห็นเครื่อง / ขาดการติดต่อบนการ์ด)


- 2026-12-17: Merged into redesign/daily-brief (2001aad). Closed by the coordinator. Not built: CI status on PR rows, because PR data has no CI field. The "รอ X จบ" reason is worked out in the page from `/api/queue`, because `GET /api/tickets/:ref/run` gives no reason. Not checked by hand: the empty state, and running cards for runs started from the board.
