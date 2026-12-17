# 03: แยกตัวเปิดงานออกจากการตัดสินว่ารันได้ไหม

**What to build:** ปุ่ม "รัน" บนเครื่อง server ทำงานเหมือนเดิมทุกอย่าง แต่โค้ดที่สร้าง worktree เปิด OpenCode และเฝ้า process เป็นโมดูลที่เรียกได้โดยไม่มีฐานข้อมูล เพื่อให้ตัวรันประจำเครื่องใช้ชุดเดียวกัน (ADR-0007)

**Blocked by:** —

**Status:** done

- [x] `src/core/runner.ts` เหลือส่วนของ Board Core: ตรวจว่ารันได้ไหม, บันทึก `ticket_runs`, ย้ายสถานะ Ticket, Activity
- [x] โมดูลตัวเปิดงาน (ไม่รู้จัก `Database` / `Board`): หา `opencode`, สร้าง worktree ปกติและของ PR, เปิด process แบบ detached พร้อม log 0600, รอช่วง grace, ตรวจว่า pid ยังเป็นการรันเดิม, อ่านท้าย log — รับข้อมูลของงาน (ref, ชื่อ, branch, PR, session เดิม) และ path ของ repo คืนผลเป็นข้อมูล
- [x] `run-prompt.ts` ถูกเรียกจากตัวเปิดงาน ไม่ใช่จากส่วนของบอร์ด
- [x] ไม่เปลี่ยน schema, API หรือพฤติกรรม: `test/run.test.ts` และ `test/pr-sync.test.ts` ผ่านโดยไม่แก้ test

## Comments

- 2026-12-17 — ตัวเปิดงานอยู่ที่ `src/core/launcher.ts` (`launch`, `endedWithin`, `isAlive`, `runOutcome`, `searchPath`, `LaunchError`) import แค่ `domain.ts` กับ `run-prompt.ts`; `src/core/runner.ts` เหลือกฎว่ารันได้ไหม, `ticket_runs`, สถานะ Ticket และ Activity. `clip` ย้ายไป `domain.ts` (`board.ts` re-export), `pr-sync.ts` ใช้ `searchPath` จาก launcher. ไม่มี test ใหม่: `test/run.test.ts` และ `test/pr-sync.test.ts` ผ่านโดยไม่แก้
  - Follow-ups: ticket 04 เรียก `launch` จากตัวรันโดยส่ง `logDir` ของตัวเอง และรายงาน `LaunchError.message` เป็น "เริ่มไม่ได้", `runOutcome` เป็น "จบ"
