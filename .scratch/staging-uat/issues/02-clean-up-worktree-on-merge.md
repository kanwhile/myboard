# 02: ลบ worktree ทันทีที่ PR merge

**What to build:** worktree ของ Ticket ถูกลบเมื่อ PR merge แล้ว แม้ Ticket ยังอยู่ที่ "ทดสอบบน staging" — ทั้งบนเครื่อง server และบนเครื่องที่มีตัวรัน เพราะ branch ที่ merge แล้วใช้ต่อไม่ได้ การแก้หลัง UAT เริ่ม branch ใหม่เสมอ

Spec: `../spec.md` (user stories 25–26)

**Blocked by:** 01 — PR merge แล้วไปทดสอบบน staging ก่อน done

**Status:** ready-for-agent

- [ ] เงื่อนไขลบ worktree (Board Core cleanup) เปลี่ยนจาก "done และ PR MERGED" เป็น "PR MERGED" ไม่ว่าสถานะ — ยังไม่ลบระหว่างที่การรันของ Ticket นั้นทำงานอยู่
- [ ] `GET /api/runner/cleanup` คืน ref ของ Ticket ที่ on-staging + PR merged ด้วย; ตรวจว่าสัญญาบอร์ด↔ตัวรันไม่เปลี่ยนรูป (ถ้าเปลี่ยนต้องขึ้นเลข protocol)
- [ ] การลบด้วยมือของเจ้าของ (ที่ปฏิเสธเมื่อยังไม่ merge) ใช้เงื่อนไขเดียวกัน
- [ ] test ผ่าน HTTP: `test/run.test.ts` (เครื่อง server), `test/remote-run.test.ts` (ตัวรันจริงเป็น process)

## Comments
