# 04: หน้าเว็บแสดง "ทดสอบบน staging"

**What to build:** หน้าคิวมีคอลัมน์ "ทดสอบบน staging" ระหว่าง "รีวิว" กับ "เสร็จ" การ์ดในคอลัมน์นั้นมีลิงก์ staging และเลข PR ให้กดไปทดสอบได้ และหน้า Ticket แสดงวิธีทดสอบบน staging

Spec: `../spec.md` (user stories 17–19)

**Blocked by:** 01 — PR merge แล้วไปทดสอบบน staging ก่อน done

**Status:** ready-for-agent

- [ ] คอลัมน์ "ทดสอบบน staging" ในหน้าคิว ระหว่าง "รีวิว" กับ "เสร็จ"; ป้ายสถานะใหม่ทุกที่ที่แสดงสถานะ Ticket (pill, ตัวกรอง, ตัวเลือกเปลี่ยนสถานะของเจ้าของ)
- [ ] การ์ด Ticket ที่ on-staging แสดงลิงก์ staging ของระบบและเลข PR
- [ ] หน้า Ticket แสดงหัวข้อ "วิธีทดสอบบน staging" เหมือนหัวข้ออื่น
- [ ] ใช้ Web Awesome และธีมตาม `DESIGN.md` (ADR-0004) — import จาก `public/kit.ts`
- [ ] test: `test/page.test.ts`

## Comments
