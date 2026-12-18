# 14: จัดการ todo และฝากข้อความถึง Agent

**What to build:** เจ้าของยกเลิก todo ที่ไม่ต้องทำแล้ว, ลบ todo ชนิด manual ที่จดเอง, ใส่ความเห็นตอนอนุมัติ (approve), และฝากข้อความถึง Agent ได้ทั้งจากแผ่น secret ในกองรอคุณและจาก Ticket drawer โดยข้อความนั้นปลุก Agent จริง (waker เดียวกับที่ใช้ตอนตอบ todo) และ Agent อ่านได้ผ่าน MCP

ดู spec หัวข้อ "ส่วนขยาย 2026-12-18" และ story 21, 58 · Comments ของ ticket 02 และ 03 · `src/core/inbox.ts`, `src/core/waker.ts`

**Blocked by:** —

**Status:** done

- [x] Board Core + REST: ยกเลิก todo (Agent ที่รออยู่ถูกปลุกและรู้ว่าถูกยกเลิก), ลบ todo manual ของเจ้าของ, approve พร้อมความเห็น
- [x] ข้อความถึง Agent: ผูกกับ Ticket หรือ todo, ปลุก Agent ผ่าน waker, Agent อ่านผ่าน MCP (tool เดิมหรือ tool ใหม่ — ตัดสินใจและบอกใน Comments) และแสดงใน Activity
- [x] หน้าเว็บ: ปุ่ม "ยกเลิก todo" และ "ฝากถึง Agent" บนแผ่น secret, "ลบ" บนแผ่น manual, ช่องความเห็นตอนอนุมัติ, "ฝากถึง Agent" ใน drawer ใช้ route ใหม่แทนการเขียน Activity
- [x] test ผ่าน HTTP (REST และ MCP)
- [x] `bun test`, `bun run typecheck`, `bun run build` ผ่าน

## Comments

- Board Core + REST: `POST /api/requests/:id/cancel` (`reason` ไม่บังคับ) → status ใหม่ `cancelled`, answer `ยกเลิก: …`, Agent ที่รออยู่กลับเป็น working และถูกปลุก (key `todo-<id>-cancelled`) เมื่อไม่มี todo blocking อื่น · listener ของ todo ที่ "done" (PR review, write-back) ไม่ทำงานกับ todo ที่ยกเลิก · `DELETE /api/requests/:id` ลบได้เฉพาะ todo ที่เจ้าของจดเอง (ไม่มี Agent) ทั้งที่เปิดและปิดแล้ว — todo ของ Agent ตอบ 409 ให้ยกเลิกแทน · approve รับ `comment` → answer `อนุมัติแล้ว — ความเห็น: …` (`approvedAnswer` / `isApproval` ใน `src/core/request-domain.ts`; tracker และ pr-sync นับเป็นการอนุมัติ)
- ข้อความถึง Agent: ตาราง `messages` + `src/core/messages.ts` · `POST /api/requests/:id/messages` (ถึง Agent ที่ฝาก todo) และ `POST /api/tickets/:ref/messages` (ถึง Agent ที่ชื่อตรงกับ `by` ของ Ticket; ไม่มี = เก็บไว้ที่ Ticket ไม่ปลุกใคร) · บันทึก Activity `ฝากถึง <Agent> เรื่อง <todo #id | ref>: …` และ publish `message.sent` ที่ waker ใช้ปลุก (key `message-<id>`)
- MCP: ตัดสินใจเพิ่ม tool ใหม่ `get_messages` (`ticket` ไม่บังคับ) แทนการยัดใน `get_request` เพราะข้อความผูกกับ Ticket ได้โดยไม่มี todo · ไม่ใส่ ticket = ข้อความถึงตัวเอง, ใส่ ticket = ทุกข้อความของ Ticket นั้น · เพิ่มบรรทัดใน `agentInstructions` ให้ Agent เรียก get_messages และรู้จัก status cancelled
- กระจก todo (ADR-0003): ไม่ต้องแก้ — remote push ใหม่ทุก `todo.*` (มี `todo.cancelled`, `todo.deleted`) todo ที่ยกเลิก / ลบหายจาก snapshot ถัดไป กระจกยังรับข้อมูลทางเดียว (test ใน `test/remote.test.ts`)
- หน้าเว็บ: secret มีช่อง "ฝากถึง <Agent>" ที่มีปุ่ม "ฝาก" ของตัวเอง (ส่งทันที todo ยังเปิด — ไม่ส่งพร้อม "ส่ง" เพราะจะปลุก Agent สองครั้งติดกัน) และ "ยกเลิก todo" (ไม่มีช่องเหตุผลในหน้าเว็บ ถ้าอยากบอกเหตุผลให้ฝากข้อความก่อน) · manual ของเจ้าของมี "ลบ" · approve ช่องเดียวเป็นความเห็นตอนอนุมัติ และเป็นสิ่งที่ขอแก้ตอนกดขอแก้ · drawer ใช้ route ใหม่
- ข้อจำกัด: Ticket ที่ `by` ไม่ตรงกับชื่อ Agent ที่เชื่อมบอร์ด (เช่น seed `opencode` หรือการรันจากปุ่ม "รัน" ที่ไม่มี Agent เชื่อม) → ข้อความรออยู่ที่ Ticket ไม่มีการปลุก
- ตรวจด้วยมือ (seed ใน HOME ชั่วคราว, port 4714): ฝากถึง Agent บนแผ่น secret → toast + Activity, ยกเลิก todo → แผ่นปลิว status cancelled, approve พร้อมความเห็น → answer มีความเห็น, ลบ todo manual → หายจากกอง, drawer INV-POS-3 ฝาก → Activity + toast "ฝากไว้ที่ Ticket", ช่องฝาก + ปุ่มในธีมมืด · ไม่ได้ตรวจการปลุกจริงด้วย openbot-cli (มีใน test ด้วย fake)

- 2026-12-18: Merged into redesign/daily-brief (6133a83, merge 8573386). Closed by the coordinator. Not checked: a real wake through openbot-cli (the tests use a fake). A Ticket message reaches nobody if no Agent name matches the Ticket's `by`.

- 2026-12-18: Review fix (7aaae15) replaced name matching. A Ticket message now goes only to the Agent in `tickets.agent_id`, the last Agent whose tracker write on the Ticket went through. With no Agent or a revoked one, nobody is woken and the drawer shows a notice.
