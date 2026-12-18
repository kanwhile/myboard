# 01: PR merge แล้วไปทดสอบบน staging ก่อน done

**What to build:** เมื่อ PR ของ Ticket merge (ใน GitHub หรือฉันติ๊ก todo รีวิว) และระบบมีลิงก์ staging บอร์ดย้าย Ticket ไป "ทดสอบบน staging" และเปิด todo ให้ฉันทดสอบ พร้อมลิงก์ staging และวิธีทดสอบ ฉันกด "ผ่าน" แล้ว Ticket เป็น done หรือ "ขอแก้" แล้ว Ticket กลับไปกำลังทำพร้อมความเห็นของฉัน ระบบที่ไม่มีลิงก์ staging ปิดเป็น done เหมือนเดิม

Spec: `../spec.md` (user stories 1–8, 12–16, 20–21, 28–31)

**Blocked by:** —

**Status:** ready-for-agent

- [ ] สถานะ `on-staging` (ป้าย "ทดสอบบน staging") ระหว่าง `in-review` กับ `done` — schema รับสถานะใหม่, `AGENT_MOVES` มี `on-staging: []`, Agent ย้ายเข้า/ออกผ่าน MCP ถูกปฏิเสธ
- [ ] ทั้งสองทางที่ merge ปิด Ticket (pr-sync และติ๊ก todo รีวิว) ใช้ฟังก์ชันเดียวที่ตัดสินจาก `links.staging`: มี → `on-staging` + todo UAT, ว่าง → `done`
- [ ] todo UAT: ชนิด `approve`, source ของตัวเอง, `once`, title `ทดสอบบน staging · <ref> <ชื่อ>`, `where.url` = ลิงก์ staging, detail = หัวข้อ "วิธีทดสอบบน staging" หรือคำเตือน "ไม่มีวิธีทดสอบ — ทดสอบตาม acceptance criteria"
- [ ] หัวข้อ "วิธีทดสอบบน staging" ใน `SECTION`; Agent เขียนได้ด้วยช่องทางเขียนหัวข้อที่มีอยู่; ไม่บังคับ
- [ ] ผ่าน → `done`; ขอแก้ → ความเห็นลงหัวข้อ "ขอแก้จากเจ้าของ" + `in-progress` — เฉพาะเมื่อ Ticket ยังอยู่ที่ `on-staging`
- [ ] เจ้าของย้าย Ticket ออกจาก `on-staging` ด้วยมือ → todo UAT ที่เปิดอยู่ถูกปิด
- [ ] Activity: "<ref> → ทดสอบบน staging", "UAT ผ่าน", "UAT ขอแก้"
- [ ] ข้อความ "ผ่าน" ใน todo รีวิว PR บอกว่าจะไปทดสอบบน staging (ระบบที่ไม่มี staging ปิดเป็น done)
- [ ] ADR-0008 (done = ผ่าน UAT · ลิงก์ staging ว่าง = ข้าม UAT · merge = ขึ้น staging) และคำ "ทดสอบบน staging (UAT)" ใน GLOSSARY; ชี้ ADR ใหม่ใน AGENTS.md
- [ ] test ผ่าน HTTP: `test/pr-sync.test.ts`, `test/tracker.test.ts` (และ `test/inbox.test.ts` ถ้าเหมาะ)

## Comments
