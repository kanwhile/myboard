# 04: เชื่อมคลังโน้ตกับของเดิม

**What to build:** ยกของที่มีอยู่ขึ้นเป็นโน้ต และแปลงไอเดียเป็นงาน: "เก็บเป็นโน้ต" บน todo ตัดสินใจที่ตอบแล้ว และบนบันทึกไทม์ไลน์ของเจ้าของ; โน้ตไอเดีย → ระบบใหม่ (เฟส Idea/Scoping) หรือ → ส่งให้ OpenBot วางแผน (ใช้ช่องทางปลุกเดิม)

**Blocked by:** 01, 03

**Status:** ready-for-agent

- [ ] `POST /api/notes/from-request/:id` — เฉพาะ decision ที่ปิดแล้ว; เติม title, ตัวเลือก, คำตอบ, ระบบ, Ticket; `source = request:<id>`
- [ ] `POST /api/notes/from-activity/:id` — เฉพาะบันทึกของเจ้าของ
- [ ] `POST /api/notes/:id/to-project` — สร้างระบบเฟส Idea และผูกโน้ต
- [ ] `POST /api/notes/:id/to-plan` — บันทึกเหตุการณ์ + ปลุก Agent ผู้วางแผนที่มี dispatch
- [ ] ปุ่มในหน้ารอคุณ (ทำแล้ว), ไทม์ไลน์ และหน้าโน้ตไอเดีย
- [ ] test: เงื่อนไขของแต่ละทาง + เหตุการณ์ปลุก

## Comments
