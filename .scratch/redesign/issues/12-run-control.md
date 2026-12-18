# 12: คุมการรันจาก Ticket drawer — หยุด, เหตุผลที่รันไม่ได้, log

**What to build:** เจ้าของหยุดการรันที่กำลังเดินได้จาก drawer (ทั้งรันในเครื่องนี้และรันบนเครื่องอื่นผ่านตัวรัน ADR-0007), เห็นเหตุผลจากบอร์ดว่าทำไม Ticket ยังรันไม่ได้ก่อนกดรัน (เช่น "รอ X จบก่อน · รันทีละงานต่อระบบ") และเปิด log ของ OpenCode ของการรันนั้นได้

ดู spec หัวข้อ "ส่วนขยาย 2026-12-18" และ "Ticket drawer" · ADR-0006, ADR-0007 · Comments ของ ticket 02 และ 08

**Blocked by:** —

**Status:** ready-for-agent

- [ ] Board Core + REST: หยุดการรันของ Ticket (ในเครื่อง: หยุด process OpenCode ที่บอร์ดเปิด; เครื่องอื่น: ส่งคำสั่งหยุดผ่านสัญญาบอร์ด↔ตัวรัน `src/core/runner-protocol.ts` และตัวรันหยุดงาน) การรันที่หยุดแล้วบันทึกผลและ Activity
- [ ] `GET /api/tickets/:ref/run` ตอบเหตุผลที่รันไม่ได้เป็นข้อความจากบอร์ด (กฎอยู่ใน Board Core ที่เดียว) หน้าเว็บแสดงเหตุผลนั้นใน drawer และหน้าคิว โดยไม่คิดกฎเอง
- [ ] เก็บ log ของการรัน (stdout/stderr ของ OpenCode ในเครื่อง; ตัวรันส่งท้าย log กลับมาพร้อมรายงาน) และ REST ให้หน้าเว็บอ่าน "ดู log" ใน drawer เปิด log จริง
- [ ] ถ้าเลข protocol ต้องเปลี่ยน ให้ตัวรันรุ่นเก่ากับบอร์ดรุ่นใหม่ (หรือกลับกัน) ตอบ error ที่อ่านเข้าใจ ไม่พังเงียบ
- [ ] test ผ่าน HTTP (รวมตัวรันจริงเป็น process ตาม `test/machine-helpers.ts`) — ห้ามแตะ service / ssh จริง และห้ามสั่ง OpenCode จริง
- [ ] `bun test`, `bun run typecheck`, `bun run build`, `bun run smoke` ผ่าน
