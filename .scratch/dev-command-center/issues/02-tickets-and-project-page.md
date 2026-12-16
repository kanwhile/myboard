# 02: Tickets ของระบบ + หน้าระบบ

**What to build:** ระบบมี **Ticket** ของตัวเอง ฉันเปิดหน้าระบบ (`#/p/<code>`) เห็นบอร์ด 4 คอลัมน์ ต้องทำ · กำลังทำ · รอรีวิว PR · เสร็จ เพิ่ม Ticket ได้ ลากข้ามคอลัมน์เพื่อเปลี่ยนสถานะ และคลิก Ticket เพื่อดู/แก้รายละเอียด การ์ดบน Command Center แสดง "ความคืบหน้า (n Tickets)" + % และชิป ทำอยู่ / รอทำ / เสร็จ x/n จากข้อมูลจริง

สถานะ Ticket ใช้ state machine ตาม spec (จาก prototype):
```
draft → queued → in-progress → in-review → done
in-progress → unclear → queued
* → *   (เจ้าของเปลี่ยนเองได้เสมอ — บันทึก Activity)
```
Progress = done ÷ Tickets ที่ไม่ใช่ draft · Bucket: ทำอยู่ = in-progress + in-review + unclear, รอทำ = queued, เสร็จ = done

**Blocked by:** 01 — Walking skeleton

**Status:** ready-for-agent

- [ ] สร้าง Ticket ได้ ได้ `ref` = `<code>-<n>` ที่ไม่เปลี่ยนตลอดชีวิต พร้อมชื่อ รายละเอียด AC (รายการ + done) priority P1–P3 และ Blocked by
- [ ] เปลี่ยนสถานะ Ticket ได้ทุกทางเมื่อเป็นเจ้าของ และทุกการเปลี่ยนถูกบันทึก
- [ ] progress และ bucket ที่ REST คืนให้ตรงกับนิยามใน spec (ไม่นับ draft)
- [ ] การ์ดบน Command Center แสดงความคืบหน้า (n Tickets), %, ชิป ทำอยู่ / รอทำ / เสร็จ x/n และชิป Draft เมื่อมี
- [ ] คลิกการ์ดหรือ "เปิดดู Tickets ›" เปิดหน้าระบบ `#/p/<code>` (URL แชร์ได้, กด Back ได้)
- [ ] หน้าระบบ: ส่วนหัว (ชื่อ หมวด รหัส repo กำหนดส่ง อัปเดตล่าสุด stack %), เลือกเฟส/สุขภาพงานจากส่วนหัวได้, แถบขวา ขั้นถัดไป (แก้ได้) · ติดปัญหา (ปุ่มแก้แล้ว) · Milestones (เฟส) · Git
- [ ] บอร์ด 4 คอลัมน์ ลาก Ticket ข้ามคอลัมน์แล้วสถานะเปลี่ยนและคงอยู่หลัง reload
- [ ] เพิ่ม Ticket ท้ายคอลัมน์ต้องทำ แล้วเข้าคิว (`queued`) ทันที
- [ ] คลิก Ticket เปิดหน้าต่างรายละเอียด: AC ติ๊กได้, ผู้วางแผน, ผู้ทำ, priority, Blocked by, เปลี่ยนสถานะเอง
- [ ] test ครอบ: สร้าง Ticket, ref ต่อเนื่องต่อระบบ, progress/bucket, เปลี่ยนสถานะโดยเจ้าของ
