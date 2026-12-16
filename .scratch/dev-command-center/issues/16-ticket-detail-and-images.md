# 16: รายละเอียด Ticket แบบ markdown + รูปแนบ

**What to build:** ใน dialog ของ Ticket ฉันเขียนรายละเอียดงานเป็น markdown (หัวข้อ รายการ โค้ด ลิงก์) แล้วสลับดูผลได้ และแนบรูปได้ด้วยการวาง (Cmd/Ctrl+V) ลากมาวาง หรือเลือกไฟล์ — รูปขึ้นในรายละเอียดตรงตำแหน่งที่วาง และอยู่ในแถวรูปแนบของ Ticket ให้กดดูเต็มหรือลบได้ Agent ที่ทำ Ticket เห็นรายการรูปใน `get_card` อ่านรูปจริงผ่าน MCP ได้ และแนบรูปเองได้ (เช่น screenshot ตอน verify)

**Blocked by:** 02 — Tickets ของระบบ + หน้าระบบ, 04 — devboard tracker + คิว, 15 — Web Awesome

**Status:** done

- [x] รูปเก็บเป็น BLOB ใน SQLite (ตาราง `ticket_attachments`) — backup ไฟล์เดียวครอบคลุมรูปด้วย (ADR-0002)
- [x] รับเฉพาะ PNG / JPEG / GIF / WebP ตรวจจากเนื้อไฟล์ ไม่เชื่อ content-type ที่ส่งมา (ไม่รับ SVG / HTML) และไม่เกิน 10 MB ต่อรูป
- [x] REST: `POST /api/tickets/:ref/attachments?name=` (body = ไฟล์ดิบ, content-type `image/*`), `GET /api/attachments/:id` (ไฟล์ + content-type ที่ตรวจแล้ว + `nosniff`), `DELETE /api/attachments/:id`
- [x] Ticket จาก API มี `attachments` (id, ชื่อไฟล์, ชนิด, ขนาด, ผู้แนบ, เวลา, url) — ไม่มีเนื้อไฟล์
- [x] แนบ / ลบรูปลง Activity ของระบบ และส่ง `ticket.updated` ให้หน้าเว็บอัปเดตสด
- [x] ลบ draft ลบรูปแนบของมันด้วย
- [x] MCP: `get_card` มีรายการรูป, `get_card_attachment(ref, id)` คืนรูปเป็น MCP image content, `attach_card_image(ref, data(base64), filename?)` แนบรูปในชื่อ Agent (ต้องมีสิทธิ์ write) — Agent ลบรูปไม่ได้
- [x] หน้าเว็บ: รายละเอียดแก้ / ดูผล markdown (render ปลอดภัย: escape HTML ดิบ, ลิงก์เฉพาะ http(s), รูปเฉพาะ `/api/attachments/`), วาง / ลาก / เลือกไฟล์แล้วแทรก `![ชื่อ](/api/attachments/<id>)`, แถวรูปแนบดูเต็ม / ลบ
- [x] test ผ่าน HTTP (REST + MCP); `bun test` และ `bun run typecheck` ผ่าน

## Comments

- 2026-12-16 — Implemented. **Storage**: migration `ticket_attachments` (BLOB + filename, mime, size, author, at). `src/core/attachments.ts` holds the rules. The type comes from the magic bytes (PNG / JPEG / GIF / WebP). The size limit is 10 MB. A filename loses any path and control characters, and a missing one becomes `image.<ext>`. Owner attachments are logged here; an Agent's are logged by the tracker as that Agent. Every write sends `ticket.updated`. `deleteDraft` deletes the draft's images too, because the foreign key requires it. **REST** (`src/http/attachments-rest.ts`):
  - `POST /api/tickets/:ref/attachments?name=`: the body is the raw file. The content-type must be `image/*`, otherwise 415, which keeps the request non-simple. A file over 10 MB gets 413.
  - `GET /api/attachments/:id`: sends the checked type, `nosniff`, `CSP: sandbox` and an immutable cache.
  - `DELETE /api/attachments/:id`.

  **MCP**: `get_card` returns `card.attachments`. `get_card_attachment(ref, id)` returns MCP `image` content plus `{ ref, attachment }`, and treats another Ticket's attachment as not found. `attach_card_image(ref, data, filename?)` needs write scope and accepts a `data:` prefix. The Agent instructions and the spec's MCP section cover these. **Page**:
  - รายละเอียด switches between แก้ไข and ดูผล (`wa-radio-group`). It opens in ดูผล when there is a detail and in แก้ไข when there isn't.
  - `public/markdown.ts` uses marked 11 (already a dependency of Web Awesome, now declared). Raw HTML is escaped, links allow only http, https and mailto, and images show only the Ticket's own `/api/attachments/<id>`; a deleted image shows "(ถูกลบแล้ว)".
  - Paste, drop and the แนบรูป button upload the file and insert `![name](url)` at the cursor while editing, or at the end otherwise, then save the detail.
  - The image row uses `wa-lightbox` (the full-size viewer, with the kit's bundled system icons) and `wa-format-bytes`. Deleting asks with `ask()`.

  **Tests**: `test/attachments.test.ts` (13, over REST, MCP and SSE). I checked in a real browser on a separate port and DB: view and edit mode, paste at the cursor, drop, the lightbox (Esc closes only the lightbox), delete plus the "(ถูกลบแล้ว)" placeholder, and dark mode. The compiled binary also stores and serves the same bytes.
  - Known limit: "Agent ลบรูปไม่ได้" holds only because MCP has no delete tool. `DELETE /api/attachments/:id`, like the rest of the REST API, trusts any caller on this machine, so an Agent could call it with curl.
- 2026-12-16 — Code review fixes:
  - Radius uses theme tokens.
  - The upload goes through `api()` (new `file` option).
  - `markdown.ts` builds a renderer per call instead of keeping module state.
  - The "belongs to this Ticket" rule moved into core (`readTicketAttachment`), and the 10 MB message is in one place (`TOO_LARGE`).
  - MCP refuses base64 over 10 MB before decoding.
  - A file with an empty type from some drag sources is sent as `image/*`, and the board checks the bytes.
  - Inserting after an upload uses the textarea that is on screen, in case the dialog re-rendered.
  - A test for the live `ticket.updated` event was added.
