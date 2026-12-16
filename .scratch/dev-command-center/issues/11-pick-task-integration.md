# 11: ต่อเข้ากับชุด skill `pick-task`

**What to build:** `/run-task-queue` และ `/pick-task` ใช้บอร์ดเป็น tracker ได้จริง: ตั้ง `kind: devboard` ใน `.claude/task-queue.md` ของ repo แล้วทั้ง 5 การกระทำ (อ่านคิว · อ่านการ์ด · เปลี่ยนสถานะ · เขียนกลับ · หา PR) วิ่งผ่าน MCP ของบอร์ด และ `/setup-task-queue` ตั้งค่า / ตรวจ (doctor) tracker kind นี้ได้

หมายเหตุ: ticket นี้แก้ไฟล์ skill ที่อยู่นอก repo นี้ (ชุด skill ของเครื่อง) ซึ่งใช้กับทุก repo

**Blocked by:** 04 — Tracker `devboard` + หน้าคิว, 07 — การเขียนกลับของ `pick-task` → รอคุณ / Attention

**Status:** ready-for-agent

- [ ] `trackers.md` ของ pick-task, run-task-queue และ setup-task-queue มีหัวข้อ `devboard` ที่ map 5 การกระทำไปยัง `list_cards`, `get_card`, `set_card_status`, `append_card_section`, `get_card_pr`
- [ ] ระบุค่าที่ต้องใช้ใน `tracker` (ชื่อ MCP server, รหัสระบบ) และ `สถานะ` ให้ตรงกับชื่อสถานะ Ticket
- [ ] อธิบาย ref ของการ์ด (`<code>-<n>`) และเลขของการ์ดสำหรับตั้งชื่อ worktree / branch / agent
- [ ] `/setup-task-queue` รู้จัก kind `devboard` ทั้งตอนสร้าง config และตอนตรวจ (เช็กว่าเชื่อม MCP ได้และระบบมีอยู่)
- [ ] หน้าเชื่อมต่อ Agent ของบอร์ดแสดงตัวอย่าง `.claude/task-queue.md` ที่ตรงกับเอกสาร
- [ ] ตรวจจริง: รัน 5 การกระทำกับ server ที่รันอยู่ด้วย repo ทดสอบหนึ่งตัว จนครบวง queued → in-progress → in-review → done และวง `## รอเจ้าของตัดสิน` → unclear → queued
- [ ] kind เดิม (notion, github-project, github-issues) ทำงานเหมือนเดิม
