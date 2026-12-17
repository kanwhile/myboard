# 20: ลบ worktree ของ Ticket ที่ PR merge แล้ว

**What to build:** เมื่อ PR ของ Ticket ถูก merge และ Ticket เป็น `done` บอร์ดลบ worktree และ branch ในเครื่องของ Ticket นั้นให้เอง ไม่ว่ารันบนเครื่อง server หรือเครื่องอื่น และไม่ลบงานที่ยังไม่ได้ push

**Blocked by:** 18 — กดรันจากใน Ticket, 19 — ปิด Ticket ตาม GitHub, multi-machine-runs 04 — รันบนเครื่องอื่น

**Status:** done

- [x] Ticket เป็น `done` เพราะ PR merge แล้ว (pr-sync เห็นเอง หรือเจ้าของติ๊ก "รีวิวและ merge PR" แล้ว GitHub ยืนยันว่า merge แล้ว): บอร์ดลบ worktree ของการรันบนเครื่อง server (`git worktree remove`) และ branch ในเครื่องของ worktree นั้น
- [x] ลบเฉพาะ worktree ที่การรันของบอร์ดบันทึกไว้ (`ticket_runs.worktree` / `runner-runs.json`) และอยู่ใต้ `<repo>/.claude/worktrees/` เท่านั้น ไม่แตะ worktree ที่ pick-task หรือคนสร้างไว้ที่อื่น และไม่แตะ checkout หลัก
- [x] ไม่ลบเลยถ้ายังมีการรันของ Ticket นั้นค้างอยู่ worktree มีไฟล์ที่ยังไม่ commit หรือไฟล์ที่ git ยังไม่ track หรือมี commit ที่ไม่อยู่บน origin (ไม่ใช้ `--force`) · ลบ branch ในเครื่องได้เฉพาะเมื่อ commit ปลายสุดของ branch อยู่บน origin แล้ว (PR ที่ squash merge ใช้ `git branch -d` ไม่ได้ ต้องตรวจกับ origin เอง)
- [x] ลบแล้วหรือไม่ได้ลบ ให้บันทึกใน Activity ของ Ticket พร้อมเหตุผลที่ไม่ลบและ path ให้เจ้าของไปจัดการเอง · ส่วน "การรัน" ของ Ticket บอกว่า worktree ถูกลบแล้ว (คำสั่ง `cd … && opencode --session …` ใช้ไม่ได้แล้ว อย่าแสดง)
- [x] เครื่องอื่น: ตัวรันลบ worktree ของตัวเอง บอร์ดไม่ส่ง path หรือคำสั่งให้ตัวรัน (ADR-0007) ตัวรันถามบอร์ดว่า Ticket ไหนที่ตัวเองมีบันทึกใน `runner-runs.json` เป็น `done` แล้ว ถามตอนต่อบอร์ดได้และถามซ้ำเป็นระยะ จากนั้นลบด้วยกฎเดียวกับข้างบน แล้วรายงานผลกลับ (ลบแล้ว / ไม่ลบเพราะอะไร) เพิ่ม route ในสัญญา `src/core/runner-protocol.ts` ห่อด้วย `runnerRoute` และขึ้นเลข `RUNNER_PROTOCOL`
- [x] โค้ดที่ตรวจและลบ worktree อยู่ในโมดูลที่ไม่รู้จัก `Database` / `Board` แบบเดียวกับ `src/core/launcher.ts` ให้บอร์ดและตัวรันใช้ชุดเดียวกัน
- [x] Ticket ที่ปิดโดยไม่ merge (PR ถูกปิดทิ้ง หรือเจ้าของย้ายเป็น `done` เอง) ไม่ลบอะไร
- [x] แก้ ADR-0006 บรรทัดที่บอกว่า "ยังไม่มีการลบ … worktree เก่าอัตโนมัติ" และ README ส่วนปุ่ม "รัน"
- [x] Test ผ่าน HTTP: `test/run.test.ts` (เครื่อง server: ลบเมื่อ merge, ไม่ลบเมื่อมีไฟล์ค้าง / commit ที่ยังไม่ push / ยังรันอยู่ / worktree อยู่นอก `.claude/worktrees`) และ `test/remote-run.test.ts` (ตัวรันจริงลบ worktree ของเครื่องตัวเองและรายงานกลับ)

## Comments

- 2026-12-17 — เปิดจากงานค้างของ ticket 18 ("old logs and worktrees are not cleaned up") และ ADR-0006 / ADR-0007 ที่จดไว้ว่ายังไม่ทำ
  - ไม่รวมในใบนี้: ลบ `runs/*.log` เก่า, ปุ่มลบ worktree เองจากหน้าบอร์ด, ลบ worktree ของ Ticket ที่ทิ้งกลางทาง (ไม่มี PR หรือ PR ถูกปิด) และ worktree บนเครื่องที่ถูกถอดไปแล้ว
- 2026-12-17 — Implemented. Checking and removing a worktree lives in `src/core/worktree-cleanup.ts`, which knows no DB and is shared by the board and the runner. Board Core is `src/core/cleanup.ts`: it runs on `ticket.updated` to done+MERGED, after a run ends, and when the board starts. Each run's result goes in `ticket_runs.cleanup` (migration `'' · removed · kept · none`). The runner side is `src/runner/cleanup.ts`, which asks on every (re)connect and every `DEVBOARD_RUNNER_CLEANUP_MS` (default 10 minutes). Protocol 4 adds `GET /api/runner/cleanup` (returns refs only) and `POST /api/runner/cleanup/:ref`. `TicketRun.worktreeRemoved` is new; once it is set, `command` = "". Tests: `test/run.test.ts` (7 cases), `test/remote-run.test.ts` (3 cases: a real runner plus a hand-rolled runner).
  - Decided along the way:
    - Nothing is deleted while a run of that Ticket is still going on any machine.
    - A worktree that was kept is never tried again; the owner deals with it.
    - A worktree already gone counts as `removed`, with nothing in Activity.
    - Once the board has the runner's report, the runner drops its record of that Ticket.
    - The "on origin" check uses `refs/remotes/origin/` without fetching. A tracking ref left behind after GitHub deleted a merged branch still counts, because that commit was pushed.
  - Differs from the spec: if the owner ticks a review but GitHub can't be asked (no gh / offline), pr-sync already counts the PR as MERGED, so the worktree is deleted in that case too. The git checks still guard work that isn't on origin.
  - Follow-ups:
    - Once a pruning fetch removes the branch of a squash-merged PR, HEAD is on no branch of origin, so the worktree is kept (with the reason in Activity) and never tried again.
    - The runner removes only the latest worktree in its record (`last.worktree`). The server removes every worktree its runs used.
    - Git-ignored files in the worktree (`.env`, `node_modules`) are deleted with it.
