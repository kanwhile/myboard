# 01: เพิ่มเครื่องเข้าบอร์ด และเห็นว่าต่ออยู่ไหม

**What to build:** ฉันเพิ่มเครื่องที่สองเข้าบอร์ดด้วย `devboard machine add` ที่เครื่อง server แล้วรัน `devboard runner` บนเครื่องนั้น หน้าบอร์ดแสดงรายชื่อเครื่องและบอกว่าเครื่องไหนต่ออยู่ ยังไม่มีการรันงาน

**Blocked by:** —

**Status:** ready-for-agent

- [ ] ตาราง `machines`: ชื่อไม่ซ้ำ, hash ของ token, เห็นล่าสุด, เวอร์ชันของตัวรัน, ถูกถอดเมื่อ (migration ต่อท้าย)
- [ ] REST ฝั่งเจ้าของ: เพิ่มเครื่อง (คืน token ครั้งเดียว), รายชื่อเครื่อง, ถอดเครื่อง (token ใช้ไม่ได้ทันที)
- [ ] CLI ที่เครื่อง server: `devboard machine add <name>` · `list` · `remove <name>`
- [ ] REST ของตัวรันใต้ `/api/runner/*` รับเฉพาะ Bearer token ของเครื่องที่ยังไม่ถูกถอด; heartbeat ส่งเลข protocol และเวอร์ชัน บอร์ดปฏิเสธ protocol ที่ไม่ตรงพร้อมข้อความให้ `devboard update`
- [ ] `devboard runner setup --board <url> --token <t>` เขียน config (0600) ในโฟลเดอร์ config ของผู้ใช้ โดยไม่สร้างฐานข้อมูลหรือ service ของบอร์ด; `devboard runner` รันค้างและ heartbeat, ต่อบอร์ดไม่ได้ก็ลองใหม่เองโดยไม่ตาย
- [ ] หน้าบอร์ดแสดงเครื่อง: ชื่อ, ต่ออยู่ / ไม่ได้ต่อ (ไม่เห็นเกิน 60 วินาที), เห็นล่าสุด — อัปเดตสดผ่าน SSE; ใช้ Web Awesome ตาม ADR-0004
- [ ] test ผ่าน HTTP: token ผิด / ถูกถอด = 401, protocol ไม่ตรง = ปฏิเสธ, ตัวรันจริงเป็น process ทำให้เครื่องขึ้นว่าต่ออยู่

## Comments
