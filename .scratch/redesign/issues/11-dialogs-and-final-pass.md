# 11: Dialog และเก็บงานสุดท้าย

**What to build:** dialog ทั้งสาม (เพิ่มระบบ, จดโน้ต, ตรวจแผน) ได้หน้าตาใหม่ตาม mockup, CSS ที่ไม่มีหน้าไหนใช้แล้วถูกลบ, เอกสารชี้ไปดีไซน์ใหม่ และทั้งบอร์ดผ่านการตรวจด้วยมือครบทุกหน้าในทั้งสองธีม

ดู spec หัวข้อ "Testing Decisions" และ "Further Notes" · mockup: ปุ่ม "ระบบใหม่", ปุ่มจดโน้ต / คีย์ N, และหน้าแผนใน `c-daily-brief.html`

**Blocked by:** 01, 02, 03, 04, 05, 06, 07, 08, 09, 10

**Status:** ready-for-agent

- [ ] dialog เพิ่มระบบ: มุมมน 22px, ชิปเลือกเฟสและสุขภาพงาน, ช่องเดิมครบ, validation เดิม
- [ ] dialog จดโน้ต: ชิปเลือกชนิด, หัวข้อ, เนื้อหา markdown, ผูกระบบ, การมองเห็น, คำเตือนความลับ, คำใบ้ ⌘/Ctrl+Enter
- [ ] dialog ตรวจแผน: หัวแผนพื้น lilac (ผู้วางแผน, รอบที่, คำอธิบาย, ความเห็นล่าสุดของเจ้าของ), รายการ draft ที่เรียง แก้ ลบได้, footer เป็นแถบ "ขอแก้ / อนุมัติทั้งหมดเข้าคิว"
- [ ] ลบ CSS / helper ที่ไม่มีหน้าไหนใช้หลังการออกแบบใหม่
- [ ] AGENTS.md: "Mockup อ้างอิง" ชี้ `.scratch/redesign/c-daily-brief.html` และ "Design tokens" ชี้ `DESIGN.md` ฉบับใหม่
- [ ] `bun test`, `bun run typecheck`, `bun run build` ผ่าน
- [ ] ตรวจด้วยมือครบตามรายการใน spec หัวข้อ Testing Decisions (ทุกเมนู ทุก sub-tab กองรอคุณ หน้าระบบ drawer 6 สถานะ dialog ทั้งสาม empty state) ทั้งสองธีม ที่ 1440 และ 1100px — บันทึกผลใน Comments ของ ticket นี้
