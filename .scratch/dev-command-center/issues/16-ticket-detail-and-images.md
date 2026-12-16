# 16: รายละเอียด Ticket แบบ markdown + รูปแนบ

**What to build:** ใน dialog ของ Ticket ฉันเขียนรายละเอียดงานเป็น markdown (หัวข้อ รายการ โค้ด ลิงก์) แล้วสลับดูผลได้ และแนบรูปได้ด้วยการวาง (Cmd/Ctrl+V) ลากมาวาง หรือเลือกไฟล์ — รูปขึ้นในรายละเอียดตรงตำแหน่งที่วาง และอยู่ในแถวรูปแนบของ Ticket ให้กดดูเต็มหรือลบได้ Agent ที่ทำ Ticket เห็นรายการรูปใน `get_card` อ่านรูปจริงผ่าน MCP ได้ และแนบรูปเองได้ (เช่น screenshot ตอน verify)

**Blocked by:** 02 — Tickets ของระบบ + หน้าระบบ, 04 — devboard tracker + คิว, 15 — Web Awesome

**Status:** ready-for-agent

- [ ] รูปเก็บเป็น BLOB ใน SQLite (ตาราง `ticket_attachments`) — backup ไฟล์เดียวครอบคลุมรูปด้วย (ADR-0002)
- [ ] รับเฉพาะ PNG / JPEG / GIF / WebP ตรวจจากเนื้อไฟล์ ไม่เชื่อ content-type ที่ส่งมา (ไม่รับ SVG / HTML) และไม่เกิน 10 MB ต่อรูป
- [ ] REST: `POST /api/tickets/:ref/attachments?name=` (body = ไฟล์ดิบ, content-type `image/*`), `GET /api/attachments/:id` (ไฟล์ + content-type ที่ตรวจแล้ว + `nosniff`), `DELETE /api/attachments/:id`
- [ ] Ticket จาก API มี `attachments` (id, ชื่อไฟล์, ชนิด, ขนาด, ผู้แนบ, เวลา, url) — ไม่มีเนื้อไฟล์
- [ ] แนบ / ลบรูปลง Activity ของระบบ และส่ง `ticket.updated` ให้หน้าเว็บอัปเดตสด
- [ ] ลบ draft ลบรูปแนบของมันด้วย
- [ ] MCP: `get_card` มีรายการรูป, `get_card_attachment(ref, id)` คืนรูปเป็น MCP image content, `attach_card_image(ref, data(base64), filename?)` แนบรูปในชื่อ Agent (ต้องมีสิทธิ์ write) — Agent ลบรูปไม่ได้
- [ ] หน้าเว็บ: รายละเอียดแก้ / ดูผล markdown (render ปลอดภัย: escape HTML ดิบ, ลิงก์เฉพาะ http(s), รูปเฉพาะ `/api/attachments/`), วาง / ลาก / เลือกไฟล์แล้วแทรก `![ชื่อ](/api/attachments/<id>)`, แถวรูปแนบดูเต็ม / ลบ
- [ ] test ผ่าน HTTP (REST + MCP); `bun test` และ `bun run typecheck` ผ่าน

## Comments
