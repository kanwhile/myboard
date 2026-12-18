# 12: คุมการรันจาก Ticket drawer — หยุด, เหตุผลที่รันไม่ได้, log

**What to build:** เจ้าของหยุดการรันที่กำลังเดินได้จาก drawer (ทั้งรันในเครื่องนี้และรันบนเครื่องอื่นผ่านตัวรัน ADR-0007), เห็นเหตุผลจากบอร์ดว่าทำไม Ticket ยังรันไม่ได้ก่อนกดรัน (เช่น "รอ X จบก่อน · รันทีละงานต่อระบบ") และเปิด log ของ OpenCode ของการรันนั้นได้

ดู spec หัวข้อ "ส่วนขยาย 2026-12-18" และ "Ticket drawer" · ADR-0006, ADR-0007 · Comments ของ ticket 02 และ 08

**Blocked by:** —

**Status:** done

- [x] Board Core + REST: หยุดการรันของ Ticket (ในเครื่อง: หยุด process OpenCode ที่บอร์ดเปิด; เครื่องอื่น: ส่งคำสั่งหยุดผ่านสัญญาบอร์ด↔ตัวรัน `src/core/runner-protocol.ts` และตัวรันหยุดงาน) การรันที่หยุดแล้วบันทึกผลและ Activity
- [x] `GET /api/tickets/:ref/run` ตอบเหตุผลที่รันไม่ได้เป็นข้อความจากบอร์ด (กฎอยู่ใน Board Core ที่เดียว) หน้าเว็บแสดงเหตุผลนั้นใน drawer และหน้าคิว โดยไม่คิดกฎเอง
- [x] เก็บ log ของการรัน (stdout/stderr ของ OpenCode ในเครื่อง; ตัวรันส่งท้าย log กลับมาพร้อมรายงาน) และ REST ให้หน้าเว็บอ่าน "ดู log" ใน drawer เปิด log จริง
- [x] ถ้าเลข protocol ต้องเปลี่ยน ให้ตัวรันรุ่นเก่ากับบอร์ดรุ่นใหม่ (หรือกลับกัน) ตอบ error ที่อ่านเข้าใจ ไม่พังเงียบ
- [x] test ผ่าน HTTP (รวมตัวรันจริงเป็น process ตาม `test/machine-helpers.ts`) — ห้ามแตะ service / ssh จริง และห้ามสั่ง OpenCode จริง
- [x] `bun test`, `bun run typecheck`, `bun run build`, `bun run smoke` ผ่าน

## Comments

- Board Core: `refusal()` / `where()` / `halt()` / `runLog()` ใน `src/core/runner.ts` · REST `POST /api/tickets/:ref/run/stop`, `GET /api/tickets/:ref/run/log`, `GET /api/tickets/:ref/run` มี `cannotRun`, `GET /api/queue` มี `cannotRun` บน queued และ review · `TicketRun.stopRequestedAt` · type `RunLog` ใน `src/core/domain.ts`
- protocol ตัวรันเป็น 4: `jobs/next` ตอบ `stop: [jobId]`, `ended` รับ `log` (ท้าย log ≤ 32 KB, `MAX_LOG_TAIL`) · migration ใหม่ใน `src/db.ts` (`stop_requested_at`, `log_tail`) — ถ้า ticket อื่นเพิ่ม migration พร้อมกัน ต้องเรียงต่อท้ายตอน merge
- หน้าเว็บ: drawer ปุ่ม "หยุด" / "กำลังหยุด", ปุ่มรันที่ปิดอยู่แสดง `cannotRun` ตามคำของบอร์ด, "ดู log" เปิด log ของ OpenCode · คิวแสดง `cannotRun` แทนปุ่มรัน
- ตรวจด้วยมือ (seed, HOME ชั่วคราว, fake opencode, ธีมสว่าง): drawer ขณะรัน → ดู log → หยุด → "เจ้าของหยุดการรัน" + "รันต่อ"; หน้าคิวแสดง "รอ INV-POS-3 จบก่อน · รันทีละงานต่อระบบ" — ไม่ได้ตรวจธีมมืด และไม่ได้ตรวจการหยุดบนเครื่องอื่นใน browser (มี test ผ่านตัวรันจริง)

- 2026-12-18: Merged into redesign/daily-brief (591473d, merge fa3348c). Closed by the coordinator. The runner protocol is now 4, so runners on other machines need `devboard update`. Not checked by hand: the dark theme, and stopping on another machine in the browser (a test with a real runner process covers it).
