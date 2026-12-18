# 02: Ticket drawer เปิดได้จากทุกหน้า

**What to build:** เจ้าของกด Ticket จากที่ไหนก็ได้ (Kanban, คิว, การ์ด Agent, ลิงก์ ref) แล้วเปิด drawer ชิดขวาสูงเต็มจอ โดยหน้าเดิมยังอยู่ข้างหลังแบบหรี่ ใน drawer เห็นทุกอย่างของ Ticket รวมถึงการรัน (ADR-0006 / 0007) และทำขั้นถัดไปได้จากปุ่มท้าย drawer — ต่อยอด `wa-drawer` ที่มีอยู่ ไม่สร้างใหม่

ดู spec หัวข้อ "Ticket drawer" และ story กลุ่ม Ticket drawer · mockup: กด Ticket ใดก็ได้ใน `c-daily-brief.html`

**Blocked by:** 01

**Status:** done

- [x] เปิดจาก view ใดก็ได้ด้วย parameter ของ Ticket ต่อท้าย route ของ view ปัจจุบัน (เช่น `#/queue?ticket=<ref>`); `#/p/<code>/<ref>` ยังทำงานเหมือนเดิม; ปิดด้วย ✕ / Esc / คลิกพื้นหลัง / Back แล้ว route กลับไปที่ view เดิม
- [x] หัว drawer: ระบบ › ref, ↑ ↓ (J / K) เลื่อนในรายการที่เปิดมา, คัดลอกลิงก์, ปิด
- [x] เนื้อหาเรียงตาม spec: pill สถานะ + ชื่อ → Agent / Branch / PR + CI / สร้างโดย → แถบเตือน (todo ที่รอ ลิงก์ไปกองรอคุณ, รีวิวขอแก้) → ขั้นตอน pick-task → การรัน (เครื่อง, session, worktree, เวลา, ข้อความล่าสุด, สถานะการรัน 4 แบบ, คำอธิบายเมื่อขาดการติดต่อ) → รายละเอียด markdown → เกณฑ์ผ่าน → PR → โน้ตที่ผูก → ประวัติ
- [ ] footer ติดล่าง: ช่องฝากถึง Agent (กำลังทำ / ถูกบล็อก) พร้อมคำเตือนห้ามใส่ค่าลับ และปุ่มตามสถานะ: Todo → รัน + เลือกเครื่อง · กำลังทำ → เปิด session / ดู log / หยุด · หยุดกลางทาง → รันต่อบนเครื่องเดิม · รีวิว → รันแก้ตามรีวิว + ปิดเป็น done · ถูกบล็อก → ไปเคลียร์ todo (+ ถอดเครื่องเมื่อขาดการติดต่อ) · draft → ตรวจในแผน · done → เปิดใหม่
- [x] ปุ่มรัน เครื่องที่เลือกได้ และเหตุผลที่รันไม่ได้มาจากคำตอบของบอร์ดทาง endpoint การรันของ Ticket — หน้าเว็บไม่คิดกฎเอง; ตัวเลือกเครื่องโผล่เฉพาะเมื่อมีหลายเครื่อง
- [x] Ticket ที่ทำผ่าน `/pick-task` ในเทอร์มินัล (ไม่มีการรันจากบอร์ด) บอกแค่ว่าไม่ได้รันจากบอร์ด
- [x] live update ไม่วาด drawer ใหม่ขณะช่องใน drawer มี focus (พฤติกรรมเดิม)
- [x] การ์ด Kanban ที่เปิดอยู่มีเครื่องหมาย และ Kanban ไม่ถูกบีบเมื่อเปิด drawer
- [x] ไม่มีการเปลี่ยน REST / MCP; test เดิมผ่านทั้งหมด
- [ ] ตรวจด้วยมือ drawer ใน 6 สถานะ (todo, draft, กำลังทำ, ถูกบล็อก, รีวิว, done) และสถานะการรัน 4 แบบ ทั้งสองธีม

## Comments

- ทางเข้า drawer สำหรับ ticket อื่น (`public/drawer.ts`): `openTicket(ref, { list?, from? })` หรือใส่ `data-open-ticket="<ref>"` บนแถว / การ์ด (คลิกและ Enter เปิดได้) · คลิกลิงก์ `#/p/<code>/<ref>` ธรรมดาก็เปิด drawer ทับหน้าปัจจุบัน · J / K เลื่อนตาม ref ใน `[data-ticket-list]` ที่ใกล้ที่สุด — ticket 04 / 08 ใส่ `data-ticket-list` ที่รายการของตัวเอง · route helper อยู่ใน `public/ticket-route.ts` (view ที่เขียน filter ลง hash ต้องห่อด้วย `keepTicket` และอ่าน filter ด้วย `viewQuery`)
- ยังไม่ได้ทำ (ต้องเพิ่ม REST ซึ่ง redesign ห้าม): ปุ่ม "หยุด" การรัน · เหตุผล "รอ X จบก่อน · รันทีละงานต่อระบบ" ก่อนกด (GET `/run` ไม่บอก — บอร์ดตอบเป็น toast ตอนกดรัน) · "ดู log" แสดงความเคลื่อนไหวของระบบที่พูดถึง ref นี้ ไม่ใช่ log ของ OpenCode · "ฝากถึง Agent" บันทึกเป็นความเคลื่อนไหวของระบบ (Agent อ่านผ่าน `get_project`) เพราะไม่มี endpoint ฝากข้อความราย Ticket
- ตรวจด้วยมือ: เปิด `#/queue?ticket=INV-POS-3` (seed, HOME ชั่วคราว, ธีมสว่าง) drawer ชิดขวา หน้าเดิมหรี่ เนื้อหาและ footer ครบ · ยังไม่ได้ตรวจ 6 สถานะ × การรัน 4 แบบ × 2 ธีม (สิทธิ์ใช้ browser ถูกปฏิเสธกลางทาง และ seed ไม่มีการรัน)


- 2026-12-17: Merged into redesign/daily-brief (4f71199, merge 52ccee4). Closed by the coordinator. Not built, because each needs a REST change: the หยุด button, the "รอ X จบก่อน" reason before รัน, and OpenCode log in ดู log. Not checked by hand: the 6 statuses, the 4 run states, the dark theme, and Esc, Back and J / K.
