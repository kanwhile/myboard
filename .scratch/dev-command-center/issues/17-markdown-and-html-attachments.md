# 17: แนบไฟล์ .md และ .html กับ Ticket

**What to build:** นอกจากรูป ฉันแนบไฟล์ .md และ .html กับ Ticket ได้ (วาง / ลาก / เลือกไฟล์) ไฟล์ขึ้นในแถว "ไฟล์แนบ" — .md กดแล้วเปิดอ่านแบบ render, .html กดแล้วเห็นพรีวิวที่ไม่รัน script พร้อมปุ่มดาวน์โหลด Agent อ่านเนื้อไฟล์เป็นข้อความผ่าน MCP และแนบไฟล์เองได้

**Blocked by:** 16 — รายละเอียด Ticket แบบ markdown + รูปแนบ

**Status:** ready-for-agent

- [ ] รับ `.md` / `.markdown` (`text/markdown`) และ `.html` / `.htm` (`text/html`) — ชนิดตามนามสกุล เนื้อไฟล์ต้องเป็น UTF-8 ไม่มี NUL; รูปยังตรวจจากเนื้อไฟล์; ไม่เกิน 10 MB ทุกชนิด
- [ ] HTML ที่แนบห้ามรันบน origin ของบอร์ดเด็ดขาด: `GET /api/attachments/:id` ของ md / html ส่งเป็น `text/plain` + `content-disposition: attachment` + `CSP: sandbox` + `nosniff`
- [ ] อัปโหลดรับ content-type `image/*`, `text/markdown`, `text/html` เท่านั้น (ทุกตัวต้อง preflight ข้ามไซต์; ไม่รับ `text/plain` เพราะเป็น simple type) — หน้าเว็บตั้งชนิดตามนามสกุลเอง
- [ ] MCP: `get_card_attachment` คืน text content สำหรับ md / html (รูปคืน image เหมือนเดิม); `attach_card_image` เปลี่ยนเป็น `attach_card_file(ref, filename, data | text)` (ต้องมีสิทธิ์ write)
- [ ] หน้าเว็บ: แถว "ไฟล์แนบ" — md / html เป็น chip; .md เปิด dialog render ด้วยตัว render ที่ปลอดภัย; .html เปิด dialog `<iframe sandbox>` (ไม่มี allow-scripts / allow-same-origin) + ปุ่มดาวน์โหลด; ลิงก์ `[x.md](/api/attachments/<id>)` ในรายละเอียดเปิดตัวดูเดียวกัน; ตัวเลือกไฟล์รับ .md / .html
- [ ] test ผ่าน HTTP (REST + MCP); ตรวจในเบราว์เซอร์ว่า `<script>` ใน HTML ที่แนบไม่รัน

## Comments
