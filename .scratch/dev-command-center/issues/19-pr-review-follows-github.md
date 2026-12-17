# 19: ขอแก้ PR แล้วรันต่อได้ และปิด Ticket ตาม GitHub

**What to build:** เมื่อฉันขอแก้ PR (หรือ PR ชน) ฉันกดรันให้ Agent แก้ใน PR เดิมได้เลย และ Ticket เป็นเสร็จเมื่อ PR ถูก merge จริงบน GitHub เท่านั้น โดยฉันยัง merge เอง

**Blocked by:** 07 — การเขียนกลับ, 18 — กดรันจากใน Ticket

**Status:** done

- [x] รัน Ticket ที่ `in-review` และ PR เป็น CHANGES_REQUESTED / DIRTY ได้ กลับเป็น `in-progress` และทำบน branch ของ PR เดิม (ไม่สร้าง branch ใหม่)
- [x] แก้เสร็จแล้วได้ todo รีวิวใบใหม่
- [x] ติ๊ก "รีวิวและ merge PR" ไม่ผ่านถ้า GitHub บอกว่ายังไม่ merge หรือปิดโดยไม่ merge; ถาม GitHub ไม่ได้ = ใช้คำของเจ้าของ และบันทึกใน Activity
- [x] PR ที่ merge แล้วบน GitHub ปิด Ticket และ todo เอง (ตรวจทุก 1 นาที) เฉพาะ PR ใน repo ของระบบ (ลิงก์ repo หรือ origin ของ `repoPath`)

## Comments

- 2026-12-17 — `src/core/pr-sync.ts` (read-only, through the owner's `gh`), `preparePrWorktree` in `src/core/runner.ts`, `fixNote` in `src/core/run-prompt.ts`. Tests: `test/pr-sync.test.ts`, `test/run.test.ts`, with a fake gh and opencode.
  - Follow-ups: the todo does not summarise the PR; CHANGES_REQUESTED or a conflict on GitHub itself is not read back; a PR merged while its Ticket is `in-progress` is not noticed until it is in review again.
