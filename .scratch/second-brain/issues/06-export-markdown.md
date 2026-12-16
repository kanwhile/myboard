# 06: export โน้ตเป็น markdown

**What to build:** `GET /api/notes/export` คืนไฟล์บีบอัดของ markdown หนึ่งไฟล์ต่อโน้ต แยกโฟลเดอร์ตามชนิด มี front matter (kind, project, ticket, tags, visibility, author, เวลา) + ปุ่มในหน้า `#/notes` — ไม่มี import (spec Out of Scope)

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] endpoint export (รวม archived, ระบุใน front matter)
- [ ] ชื่อไฟล์ปลอดภัย ไม่ชนกัน
- [ ] ปุ่มในหน้าโน้ต
- [ ] test: ครบทุกโน้ต + front matter ถูก

## Comments
