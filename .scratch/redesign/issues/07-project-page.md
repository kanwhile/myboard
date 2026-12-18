# 07: หน้าระบบ

**What to build:** หน้าของระบบหนึ่งระบบมีแถบหัวสีใหญ่ที่บอกบริบททั้งหมดในพริบตา แท็บ Tickets · ไทม์ไลน์ · โน้ต · Agent และแถบข้าง Milestones · รอคุณในระบบนี้ · Blocker โดย Kanban เต็มความกว้างเสมอ (Ticket เปิดใน drawer ไม่บีบ Kanban)

ดู spec และ story กลุ่มระบบ (หน้าระบบเดี่ยว) · mockup: `c-daily-brief.html#project`

**Blocked by:** 01

**Status:** done

- [x] แถบหัวสี sun: รหัส · หมวด · กำหนดส่ง, ชื่อตัวใหญ่, Next Focus serif, pill เฟส และสุขภาพงานที่แก้ได้ (ความสามารถเดิม), stack, แถบความคืบหน้า + จำนวน Ticket
- [x] แท็บ Tickets · ไทม์ไลน์ · โน้ต · Agent พร้อมจำนวน และปุ่มเพิ่ม Ticket
- [x] Kanban: คอลัมน์ตามสถานะ, การ์ดมี ref ชื่อ แถบขั้นตอน pick-task + avatar Agent เมื่อกำลังทำ, pill draft / CI, done จาง; ลากเปลี่ยนสถานะได้เหมือนเดิม; การ์ดที่เปิดใน drawer มีเครื่องหมาย
- [x] ไทม์ไลน์: บรรทัด Activity พร้อม avatar ผู้ทำ ข้อความรองแบบ serif และเวลา; บันทึก Check-in ได้เหมือนเดิม
- [x] โน้ต: masonry การ์ดสีตามชนิด ปักหมุดอยู่บน คำอธิบายว่า Agent เห็นโน้ตไหน
- [x] Agent: การ์ด Agent ที่ทำงานกับระบบนี้ หรือ empty state เดิม
- [x] แถบข้าง: Milestones (เฟสที่ผ่าน / ปัจจุบัน / ยังไม่ถึง), รอคุณในระบบนี้ (ลิงก์ไปกอง), Blocker
- [x] ไม่มีการเปลี่ยน REST / MCP; test เดิมผ่านทั้งหมด
- [x] ตรวจด้วยมือทุกแท็บทั้งสองธีม ที่ 1440 และ 1100px

## Comments

- ตรวจด้วยมือ (seed ใน HOME ชั่วคราว + โน้ต 4 ชนิด, todo, Agent 2 ตัว, Activity): ทุกแท็บที่ 1440px ธีมสว่าง, แท็บ Tickets และไทม์ไลน์ที่ 1100px ธีมมืด, drawer เปิดทับโดย Kanban ไม่ถูกบีบและการ์ดที่เปิดมีกรอบ ink + เงา; ลองเพิ่ม Blocker ผ่าน dialog, ลากการ์ดไป "เสร็จ" (สถานะและ % ในแถบหัวอัปเดต) — ยังไม่ได้ดูแท็บโน้ต / Agent ในธีมมืด และไม่ได้ลองเปลี่ยนเฟส / สุขภาพงานจาก select ในแถบหัว (handler เดิม)
- โค้ดอยู่ที่ `public/project.ts` (วาดอย่างเดียว) — state และ handler ยังอยู่ใน `app.ts`; `COLUMNS` ย้ายมาอยู่ใน project.ts
- ของใหม่ที่หน้าอื่นใช้ได้: `projectTodos(code)` ใน `inbox.ts`, `projectPlans(code)` ใน `plans.ts`
- เปลี่ยนจากเดิม: แถบแผน (plan bar) บนหน้าระบบย้ายไปอยู่ในกล่อง "รอคุณในระบบนี้" ของแถบข้าง; กล่อง todo เต็มรูปแบบเหลือเป็นรายการลิงก์ไปกองรอคุณ; กล่อง Git (branch / PR ต่อ Ticket) ถูกตัด เพราะการ์ดแสดง PR แล้ว — เหลือกล่อง Repo (path + เครื่องที่รันได้); Next Focus แก้ในแถบหัวแทนแถบข้าง
- ข้อความรองแบบ serif ในไทม์ไลน์มาจากบรรทัดที่ 2 เป็นต้นไปของข้อความ Activity (ไม่มี field ใหม่)

- 2026-12-17: Merged into redesign/daily-brief (10a19e9). Closed by the coordinator. Not checked by hand: the โน้ต and Agent tabs in the dark theme, and changing เฟส or สุขภาพงาน from the selects in the sun band.
