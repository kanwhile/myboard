# 05: แผนจาก OpenBot

**What to build:** ฉันคุยแผนกับ OpenBot จนนิ่ง แล้ว OpenBot เรียก `create_plan` — Ticket เข้ามาเป็น **Draft** พร้อมแถบ "OpenBot ส่งแผน" บนหน้าแรกและหน้าระบบ ฉันเปิดหน้าตรวจแผน แก้ชื่อ AC priority Blocked by เลื่อนลำดับ ลบ แล้ว **อนุมัติทั้งหมด** หรือ **อนุมัติที่เลือก** ให้เข้าคิว หรือ **ส่งกลับให้ OpenBot แก้** พร้อมความเห็น ถ้าเป็นไอเดียใหม่ แผนจะสร้างระบบใหม่ในเฟส Idea ให้ด้วย

**Blocked by:** 02 — Tickets ของระบบ + หน้าระบบ, 03 — Agent + MCP endpoint + Activity, 15 — ย้ายหน้าเว็บมาใช้ Web Awesome

**Status:** ready-for-agent

- [ ] `create_plan(project | newProject, title, note, tickets[])` สร้าง Ticket สถานะ draft ผูกกับแผน; `newProject` สร้างระบบใหม่ (เฟส Idea)
- [ ] Ticket draft ไม่นับใน progress และไม่ออกใน `list_cards(queued)`
- [ ] แถบแผน (การ์ดสี marigold ตาม `DESIGN.md`) ขึ้นบนหน้าแรกและหน้าระบบที่มีแผนรอตรวจ; Draft แสดงท้ายคอลัมน์ต้องทำพร้อมปุ่มอนุมัติ
- [ ] หน้าตรวจแผน: แก้ชื่อ AC priority Blocked by, เลื่อนขึ้น/ลง, ลบ, เลือกบางใบ
- [ ] อนุมัติทั้งหมด / อนุมัติที่เลือก → Ticket เป็น queued; แผนหายเมื่อไม่มี draft เหลือ
- [ ] ส่งกลับให้แก้พร้อมความเห็น → แผนเป็นสถานะ revising และ Agent อ่านความเห็นได้
- [ ] `revise_plan(planId, tickets…)` แทนที่/เพิ่ม draft ของแผนเดิม แล้วแผนกลับมารอตรวจ
- [ ] test ครอบ: create → draft, newProject, อนุมัติบางใบ/ทั้งหมด, ส่งกลับ → revise
