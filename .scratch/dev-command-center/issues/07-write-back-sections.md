# 07: การเขียนกลับของ `pick-task` → รอคุณ / Attention

**What to build:** เมื่อ `pick-task` เขียนกลับ Ticket ใต้หัวข้อของมัน บอร์ดเปลี่ยนสิ่งนั้นเป็นงานของฉันอัตโนมัติ: `## คำถาม` / `## รอเจ้าของตัดสิน` กลายเป็น todo ตัดสินใจ (ตัวเลือก ก/ข/ค + ตัวที่แนะนำ) ตอบแล้ว Ticket กลับเข้าคิวพร้อมคำตอบ; `## หยุดเพราะโควตา` ขึ้นใน Attention พร้อมปุ่มใส่กลับเข้าคิว; Ticket ที่เข้า `in-review` สร้าง todo "รีวิวและ merge PR" — อนุมัติแล้ว Ticket เสร็จ ขอแก้แล้ว PR เป็น CHANGES_REQUESTED

**Blocked by:** 04 — Tracker `devboard` + หน้าคิว, 06 — รอคุณ (Inbox)

**Status:** ready-for-agent

- [ ] `append_card_section(ref, heading, body)` เก็บหัวข้อไว้ใน Ticket
- [ ] `## คำถาม` หรือ `## รอเจ้าของตัดสิน` → Ticket เป็น `unclear` และเกิด todo decision (ตัวเลือกจาก body, ระบุที่มา)
- [ ] ตอบ todo decision → Ticket กลับเป็น `queued` และคำตอบถูกเขียนกลับ Ticket
- [ ] `## หยุดเพราะโควตา` → Ticket ติด quotaStop, ระบบขึ้น Attention, แท็บคิวแสดงแยก; "ใส่กลับเข้าคิว" → `queued`
- [ ] Ticket เข้า `in-review` พร้อม PR → เกิด todo approve ที่ลิงก์ PR
- [ ] อนุมัติ todo → Ticket `done` + PR MERGED; ขอแก้ → PR CHANGES_REQUESTED และ Ticket คง in-review
- [ ] test ครอบทุกเส้นทางข้างบนผ่าน MCP + REST
