# 01: ช่อง Sprint / รอบ UAT / รอบ Prod / Severity / Type / Assignee ใน Board Core, REST และ MCP

**What to build:** Ticket มีช่องใหม่ตาม spec, Sprint ใช้ร่วมทั้งบอร์ด (เจ้าของสร้าง เริ่ม ปิด), MCP ตั้งและกรองช่องใหม่ได้ และแผนรับช่องใหม่ได้ — โดยสถานะและเครื่องมือเดิมทำงานเหมือนเดิม

Spec: `../spec.md`

**Blocked by:** —

**Status:** ready-for-agent

- [ ] migration (ตาราง `sprints` + คอลัมน์ว่างได้ใน `tickets`) และ `scripts/rollback-sprint-fields.ts` (สำรอง DB ก่อน)
- [ ] domain: `SEVERITIES`, `TICKET_TYPES`, รูปแบบรอบ UAT / Prod (ตรวจวันที่จริง), `Ticket` มี sprint / uatRelease / prodRelease / severity / type
- [ ] Sprint: สร้าง (ชื่อเริ่มต้น), แก้, เริ่ม (active ทีละหนึ่ง), ปิด (`moveTo`), อ่าน — REST ของเจ้าของ
- [ ] เจ้าของแก้ช่องใหม่ผ่าน REST เดิมของ Ticket + ย้าย Ticket หลายใบไปรอบ UAT อื่น
- [ ] MCP `set_card_fields`, `list_sprints`; `list_cards` กรอง sprint / assignee / type; `create_plan` / `revise_plan` รับช่องใหม่
- [ ] Activity หนึ่งบรรทัดต่อการเปลี่ยน
- [ ] test ผ่าน HTTP: ช่องใหม่, Sprint, ตัวกรอง, แผน, Ticket เก่า (ช่องว่าง) และเส้นทางสถานะเดิม (Agent ตั้ง done / on-staging ไม่ได้)

## Comments
