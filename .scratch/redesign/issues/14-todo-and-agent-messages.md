# 14: จัดการ todo และฝากข้อความถึง Agent

**What to build:** เจ้าของยกเลิก todo ที่ไม่ต้องทำแล้ว, ลบ todo ชนิด manual ที่จดเอง, ใส่ความเห็นตอนอนุมัติ (approve), และฝากข้อความถึง Agent ได้ทั้งจากแผ่น secret ในกองรอคุณและจาก Ticket drawer โดยข้อความนั้นปลุก Agent จริง (waker เดียวกับที่ใช้ตอนตอบ todo) และ Agent อ่านได้ผ่าน MCP

ดู spec หัวข้อ "ส่วนขยาย 2026-12-18" และ story 21, 58 · Comments ของ ticket 02 และ 03 · `src/core/inbox.ts`, `src/core/waker.ts`

**Blocked by:** —

**Status:** ready-for-agent

- [ ] Board Core + REST: ยกเลิก todo (Agent ที่รออยู่ถูกปลุกและรู้ว่าถูกยกเลิก), ลบ todo manual ของเจ้าของ, approve พร้อมความเห็น
- [ ] ข้อความถึง Agent: ผูกกับ Ticket หรือ todo, ปลุก Agent ผ่าน waker, Agent อ่านผ่าน MCP (tool เดิมหรือ tool ใหม่ — ตัดสินใจและบอกใน Comments) และแสดงใน Activity
- [ ] หน้าเว็บ: ปุ่ม "ยกเลิก todo" และ "ฝากถึง Agent" บนแผ่น secret, "ลบ" บนแผ่น manual, ช่องความเห็นตอนอนุมัติ, "ฝากถึง Agent" ใน drawer ใช้ route ใหม่แทนการเขียน Activity
- [ ] test ผ่าน HTTP (REST และ MCP)
- [ ] `bun test`, `bun run typecheck`, `bun run build` ผ่าน
