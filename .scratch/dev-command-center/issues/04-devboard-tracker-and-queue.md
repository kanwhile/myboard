# 04: Tracker `devboard` + หน้าคิว

**What to build:** บอร์ดทำหน้าที่เป็น tracker ของ `/run-task-queue` และ `/pick-task` ได้: Agent อ่านคิว อ่าน Ticket เปลี่ยนสถานะ รายงานความคืบหน้า และผูก PR ผ่าน MCP ฉันเปิดแท็บ **คิว** แล้วเห็น session ที่กำลังรันพร้อมแถบขั้นตอนของ `pick-task`, Ticket ในคิวเรียงตาม priority (ใบที่ถูกบล็อกจางและบอกว่ารออะไร), และ PR ที่รอรีวิว

**Blocked by:** 02 — Tickets ของระบบ + หน้าระบบ, 03 — Agent + MCP endpoint + Activity, 15 — ย้ายหน้าเว็บมาใช้ Web Awesome

**Status:** ready-for-agent

- [ ] `list_cards(status, project?)` คืน Ticket ตามสถานะ; สำหรับ `queued` เรียง priority แล้วลำดับที่อนุมัติ และข้าม Ticket ที่ถูกบล็อก
- [ ] Ticket ถูกบล็อกเมื่อมี ref ใน Blocked by ที่ยังไม่ done; ปลดบล็อกอัตโนมัติเมื่อ Ticket ต้นทาง done
- [ ] `get_card(ref)` คืนรายละเอียด AC Blocked by ครบพอให้ `pick-task` สร้าง `task.md`
- [ ] `set_card_status(ref, status)` จาก Agent ต้องเป็นไปตาม state machine; ทางที่ผิดหรือหยิบ Ticket ที่ถูกบล็อก → ถูกปฏิเสธ
- [ ] Agent รายงาน branch, worktree, herdr tab, ขั้นตอน `pick-task` (worktree → TDD → แก้โค้ด → verify → เปิด PR → self-review → CI), บัญชี/โมเดล และ PR (เลข + สถานะ OPEN / DIRTY / CHANGES_REQUESTED / MERGED) ได้
- [ ] `get_card_pr(ref)` คืน PR และสถานะ
- [ ] แท็บคิว: กำลังรันอยู่ (แถบขั้นตอน), ในคิว (priority, ผู้วางแผน, Blocked by), รอรีวิว PR (บอกว่ารอบหน้าคิวจะทำอะไร)
- [ ] ปุ่ม "หยิบ Ticket นี้" และลากจาก ต้องทำ → กำลังทำ ในหน้าระบบ บันทึกคำสั่ง `/pick-task <ref>` และแสดงคำสั่งให้คัดลอก
- [ ] การ์ด Ticket ที่กำลังทำในหน้าระบบแสดงแถบขั้นตอน และกล่อง Git แสดง branch / worktree / PR ของระบบ
- [ ] test ครอบ: เรียงคิว, Blocked by, state machine ของ Agent, รายงานขั้นตอนและ PR
