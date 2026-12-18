# ADR-0008: done = ผ่านการทดสอบบน staging (UAT) ไม่ใช่แค่ merge

- สถานะ: ตัดสินแล้ว
- วันที่: 2026-12-19
- เกี่ยวข้อง: ADR-0006 (ปุ่มรัน), ADR-0007 (รันหลายเครื่อง) · spec `.scratch/staging-uat/spec.md`

## บริบท

ก่อนหน้านี้ Ticket ปิดเป็น done ทันทีที่ PR merge (pr-sync เห็นใน GitHub หรือเจ้าของติ๊ก todo "รีวิวและ merge PR") แต่โค้ดที่ผ่านรีวิวและ CI ยังไม่เคยถูกเจ้าของลองใช้งานจริง done จึงไม่ได้แปลว่าใช้งานได้ และถ้าเจอปัญหาหลัง merge ก็ไม่มีที่บันทึกหรือส่งกลับให้ Agent แก้ใน Ticket เดิม

ตัวเลือก:

1. **สถานะใหม่ `on-staging` ระหว่าง `in-review` กับ `done`** + todo UAT ให้เจ้าของกดผ่าน / ขอแก้
2. Ticket ใหม่สำหรับทุกปัญหาที่เจอหลัง merge — เสียบริบท และ done ยังแปลว่าแค่ merge
3. อ่านสถานะ deploy จาก GitHub Deployments / CI ก่อนเปิด UAT — แม่นกว่า แต่ต้องตั้งค่าต่อ repo และยังไม่จำเป็น

## การตัดสินใจ

เลือกตัวเลือก 1:

- **done = เจ้าของลองบน staging แล้วผ่าน** — PR ที่ merge ย้าย Ticket ไป `on-staging` (ป้าย "ทดสอบบน staging") และบอร์ดเปิด todo `approve` (source `uat`, ไม่มี Agent เป็นเจ้าของ) พร้อมลิงก์ staging และหัวข้อ "วิธีทดสอบบน staging" ที่ Agent เขียน (หรือคำเตือนเมื่อไม่มี) — ผ่าน → `done`, ขอแก้ → ความเห็นลง "ขอแก้จากเจ้าของ" และ Ticket กลับไป `in-progress` เพื่อแก้ใน branch / PR ใหม่
- **ลิงก์ staging ว่าง = ข้าม UAT** — ระบบที่ไม่มี `links.staging` (เครื่องมือในเครื่อง, library) ปิดเป็น `done` ทันทีที่ merge เหมือนเดิม; ใส่ลิงก์เมื่อไหร่ การ merge ครั้งถัดไปก็เข้า UAT
- **merge = ขึ้น staging** — บอร์ดไม่ตรวจว่า deploy เสร็จจริง ถือว่า merge แล้วอยู่บน staging
- ทั้งสองทางที่ merge (pr-sync และการติ๊ก todo รีวิว) ผ่านฟังก์ชันเดียวใน tracker (`closeMerged`) ที่ตัดสินปลายทางจาก `links.staging`
- Agent เข้าหรือออก `on-staging` ไม่ได้ (`AGENT_MOVES["on-staging"] = []`) — เป็นสิทธิ์ของเจ้าของ

## ผลที่ตามมา

- Ticket ที่ done ไปก่อนหน้านี้คงเป็น done ไม่มี migration ข้อมูล
- Ticket ที่ขึ้นอยู่กับ Ticket อื่น (Blocked by) ยังรอจนตัวนั้นผ่าน UAT เพราะ "เสร็จ" แปลว่า done เท่านั้น
- ถ้าวันหน้าอยากรอให้ deploy เสร็จก่อนเปิด UAT หรือให้ Agent ทดสอบ staging เอง ต้องเปิด ADR ใหม่
