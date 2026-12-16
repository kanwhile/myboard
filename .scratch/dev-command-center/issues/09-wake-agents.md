# 09: ปลุก Agent

**What to build:** เมื่อฉันปิด todo ที่ Agent หยุดรอ หรือส่งแผนกลับให้แก้ บอร์ดปลุก Agent ตัวนั้นให้ทำต่อทันที — OpenBot ผ่าน `openbot-cli run <agent> <ข้อความ> --id <key>` ส่วน Agent ที่ไม่มีช่องทางปลุกใช้ `get_request` เช็กเอง

**Blocked by:** 05 — แผนจาก OpenBot, 06 — รอคุณ (Inbox)

**Status:** ready-for-agent

- [ ] Agent มีการตั้งค่าช่องทางปลุก (dispatch) และชื่อ agent ปลายทาง
- [ ] ปิด todo blocking ของ Agent ที่มี dispatch → เรียก `openbot-cli run` ด้วยข้อความที่บอกว่าเรื่องไหนเสร็จ และ id ที่ไม่ซ้ำต่อเหตุการณ์
- [ ] ส่งแผนกลับให้แก้ → เรียก `openbot-cli run` พร้อมความเห็น
- [ ] ผลการปลุก (สำเร็จ / ล้มเหลว + เหตุผล) บันทึกใน Activity; ล้มเหลวไม่ทำให้การปิด todo ล้ม
- [ ] Agent ที่ไม่มี dispatch ไม่ถูกเรียก
- [ ] test ครอบ: ใช้ตัวปลุกปลอมที่ตรวจได้ว่าถูกเรียกด้วยอะไร
