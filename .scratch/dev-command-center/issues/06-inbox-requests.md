# 06: รอคุณ (Inbox)

**What to build:** Agent ฝากเรื่องที่ทำเองไม่ได้ผ่าน `request_from_me` แล้วเรื่องนั้นกลายเป็น **todo** ในหน้า "รอคุณ": ใส่ key (บอกชื่อตัวแปร + ไฟล์ พร้อมปุ่มคัดลอกบรรทัด/เปิดไฟล์), ล็อกอิน/OTP (ลิงก์ปลายทาง), ตัดสินใจ (ตัวเลือก ก/ข/ค), อนุมัติ, ทำแทน (checklist) ฉันไปทำที่ปลายทางเองแล้วกลับมาติ๊ก — **บอร์ดไม่รับค่าความลับเลย** เมื่อปิด todo ที่ Agent หยุดรอ Agent กลับเป็นสถานะกำลังทำงาน

**Blocked by:** 03 — Agent + MCP endpoint + Activity

**Status:** ready-for-agent

- [ ] `request_from_me(type, project, ticket?, title, detail, where, options?, checklist?, blocking)` รองรับ secret · login · decision · approve · manual
- [ ] `get_request(id)` คืนสถานะและคำตอบ
- [ ] ไม่มี REST หรือ MCP ใดรับค่าความลับ; todo secret เก็บเฉพาะชื่อตัวแปรและ path
- [ ] หน้า "รอคุณ" แบ่ง Agent หยุดรออยู่ / ทำเมื่อสะดวก / ทำแล้ว (พร้อมคำตอบ) และเพิ่ม todo ของตัวเองได้
- [ ] ติ๊ก / เลือกตัวเลือก / ติ๊ก checklist ครบ → todo ปิดพร้อมคำตอบ และบันทึก Activity
- [ ] ปิด todo blocking ทั้งหมดของ Agent → Agent กลับเป็นกำลังทำงาน
- [ ] todo ของระบบขึ้นในแถบขวาของหน้าระบบ, ชิป "รอคุณ n" บนการ์ด, ตัวเลขสรุป "รอคุณ" บน Command Center
- [ ] ระบบที่มี todo blocking ขึ้นใน Attention
- [ ] test ครอบ: ทุกประเภท, ไม่มี endpoint รับค่าความลับ, ปิด todo → Agent กลับมาทำงาน
