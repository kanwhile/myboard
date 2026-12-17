# 18: กดรันจากใน Ticket

**What to build:** ใน Ticket (และแท็บคิว) ฉันกด ▶ รัน แล้ว OpenCode เริ่มทำ Ticket นั้นเบื้องหลังใน worktree ของมันจนเปิด PR เห็นได้ว่ากำลังทำ จบ หรือหยุดกลางทางเพราะอะไร และกดรันอีกครั้งให้ทำต่อจากเดิมได้

**Blocked by:** 04 — devboard tracker + คิว, 07 — การเขียนกลับ

**Status:** done

- [x] ตั้ง path ของ repo ต่อระบบ (ตรวจว่าเป็น git repo) ในหน้าระบบ หรือตอนกดรันครั้งแรก
- [x] `POST /api/tickets/:ref/run`: สร้าง worktree + branch แล้วรัน OpenCode; ย้ายเป็น `in-progress` เมื่อเริ่มสำเร็จเท่านั้น ไม่งั้นอยู่ในคิวพร้อมเหตุผล
- [x] ปฏิเสธ draft, Ticket ที่ถูกบล็อก / หยุดเพราะโควตา และงานที่สองของระบบเดียวกัน
- [x] Ticket มี `run` (สถานะ session เวลา ข้อความสุดท้ายหรือ error คำสั่งเปิดดู)
- [x] รันอีกครั้งใช้ session และ worktree เดิม; ใช้กับ Ticket ที่ค้าง `in-progress` โดยไม่มีใครทำได้
- [x] บอร์ด restart แล้วงานเดินต่อ และบอร์ดตัวใหม่รู้ว่าจบเมื่อไร
- [x] test ผ่าน HTTP ด้วย opencode ปลอม

## Comments

- 2026-12-17 — Implemented in `src/core/runner.ts` (start / watch), `runs.ts` (stored runs), `run-prompt.ts` (what the Agent is told); ADR-0006. Tests: `test/run.test.ts`. Checked with the real OpenCode 2.5.1 against a throwaway board and repo, from a headless browser: ▶ รัน → asks for the path → worktree → report_card steps → `## คำถาม` (the repo had no remote) → owner answers → run again resumed the same session, and a board restart in the middle was survived. Opening a real PR was not exercised.
  - Follow-ups: a Ticket in review with CHANGES_REQUESTED / DIRTY cannot be run yet; no stop button; old logs and worktrees are not cleaned up.
