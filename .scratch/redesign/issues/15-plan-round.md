# 15: "รอบที่" ของแผน

**What to build:** แผนรู้ว่าตอนนี้เป็นรอบที่เท่าไร (รอบแรก = ส่งครั้งแรก, เพิ่มทุกครั้งที่ OpenBot ส่งแผนใหม่หลังเจ้าของขอแก้) และ dialog ตรวจแผนกับแผ่นแผนในกองรอคุณแสดง "รอบที่ N"

ดู spec หัวข้อ "ส่วนขยาย 2026-12-18" และ story 32 · Comments ของ ticket 11 · `src/core/plans.ts`, `src/core/plan-domain.ts`

**Blocked by:** —

**Status:** ready-for-agent

- [x] Board Core: นับรอบของแผน (แผนเดิมในฐานข้อมูลได้ค่าที่สมเหตุสมผลตอน migrate) REST และ MCP ส่ง field นี้ออกไป
- [x] หน้าเว็บ: "รอบที่ N" ในหัว dialog ตรวจแผนและบนแผ่นแผนในกอง
- [x] test ผ่าน HTTP
- [x] `bun test`, `bun run typecheck`, `bun run build` ผ่าน
