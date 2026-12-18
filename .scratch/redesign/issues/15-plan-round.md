# 15: "รอบที่" ของแผน

**What to build:** แผนรู้ว่าตอนนี้เป็นรอบที่เท่าไร (รอบแรก = ส่งครั้งแรก, เพิ่มทุกครั้งที่ OpenBot ส่งแผนใหม่หลังเจ้าของขอแก้) และ dialog ตรวจแผนกับแผ่นแผนในกองรอคุณแสดง "รอบที่ N"

ดู spec หัวข้อ "ส่วนขยาย 2026-12-18" และ story 32 · Comments ของ ticket 11 · `src/core/plans.ts`, `src/core/plan-domain.ts`

**Blocked by:** —

**Status:** done

- [x] Board Core: นับรอบของแผน (แผนเดิมในฐานข้อมูลได้ค่าที่สมเหตุสมผลตอน migrate) REST และ MCP ส่ง field นี้ออกไป
- [x] หน้าเว็บ: "รอบที่ N" ในหัว dialog ตรวจแผนและบนแผ่นแผนในกอง
- [x] test ผ่าน HTTP
- [x] `bun test`, `bun run typecheck`, `bun run build` ผ่าน

## Comments

- 2026-12-18: Merged into redesign/daily-brief (7a31b34). Closed by the coordinator. Not checked by hand: the dark theme and 1100px.
- 2026-12-18 (review): The round of a plan saved before the `round` column is a lower bound. The migration sets round 2 only for a pending plan with feedback, and round 1 for every other plan, so an older plan sent back more than once, or approved after a revision, shows fewer rounds than it had.
