# 03: run prompt — เขียนวิธีทดสอบ และแก้หลัง UAT ไม่ผ่านใน branch ใหม่

**What to build:** เมื่อฉันกดรัน Agent เขียนวิธีทดสอบบน staging ลง Ticket ก่อนเปิด PR และเมื่อ UAT ไม่ผ่านแล้วฉันกดรันอีกครั้ง Agent แตก branch ใหม่จาก main ล่าสุด แก้ตามที่ฉันขอ แล้วเปิด PR ใหม่ใน Ticket เดิม

Spec: `../spec.md` (user stories 9–11, 22–24, 27)

**Blocked by:** 01 — PR merge แล้วไปทดสอบบน staging ก่อน done

**Status:** done

- [x] ทุกการรัน: prompt สั่งให้เขียนหัวข้อ "วิธีทดสอบบน staging" จาก acceptance criteria เป็นขั้น "ทำอะไร → ควรเห็นอะไร" ก่อนเปิด PR (บอกช่องทางเขียนหัวข้อที่ Agent ใช้ได้)
- [x] เมื่อ `card.pr` เป็น `MERGED` และ Ticket อยู่ที่ `in-progress`: prompt สั่ง fetch main ของ origin, แตก branch `<branch เดิม>-uat<n>` (n ถัดจากที่มี), แก้ตาม "ขอแก้จากเจ้าของ" อันล่าสุด, เปิด PR ใหม่ และรายงานด้วย `set_card_pr` — ยังคงข้อห้าม merge / push main / force-push / deploy
- [x] การรันกรณีนี้ไม่ resume session เดิม และสร้าง worktree ใหม่ (ทั้งเครื่อง server และตัวรัน — ข้อมูลใน job พอให้ตัวรันรู้)
- [x] PR ใหม่ merge แล้ว Ticket กลับไป on-staging อีกรอบ (พฤติกรรมจาก 01 — ยืนยันด้วย test แบบครบวง)
- [x] test: prompt ที่ `opencode` ปลอมได้รับ ใน `test/run.test.ts` (และ `test/remote-run.test.ts` ถ้า job เปลี่ยน)

## Comments

- 2026-12-19 — ทุกการรัน: ขั้นใหม่ใน `runPrompt` (`src/core/run-prompt.ts`) ก่อน push/เปิด PR — `append_card_section("<ref>", "## วิธีทดสอบบน staging", ...)` จาก AC เป็นขั้น "ทำอะไร → ควรเห็นอะไร". แก้หลัง UAT: `uatChangesOf(card)` ใน `src/core/domain.ts` (in-progress + PR MERGED + "ขอแก้จากเจ้าของ" อันล่าสุดขึ้นต้นด้วย `UAT_CHANGES` ซึ่ง tracker ใช้เขียนด้วย); `prWork` ใน `src/core/runner.ts` ส่ง PR ที่ MERGED ไปกับงาน และเป็นรอบใหม่ (`fresh`) เมื่อยังไม่มีการรันเริ่มหลังเวลาของหัวข้อนั้น — รอบใหม่ไม่ส่ง session เดิม (ทั้ง server และ `previousSessionId` ของตัวรัน), ไม่ผูกกับเครื่องที่รันล่าสุด และ step กลับเป็น `worktree`. launcher (`prepareUatWorktree` ใน `src/core/launcher.ts`, ใช้ร่วมกับตัวรัน) fetch origin แล้วแตก `<branch เดิมที่ตัด -uatN ออก>-uat<n>` (n ถัดจาก branch -uatN ที่มีในเครื่องหรือบน origin) จาก main ของ origin ใน worktree ใหม่ `.claude/worktrees/<ref>-uat<n>`; รันซ้ำหลังรอบนั้นถูกตัดกลางคัน = ทำต่อใน worktree/session เดิม. prompt รอบนี้ (`uatNote`) บอกว่า PR #n merge แล้ว ให้อ่าน "ขอแก้จากเจ้าของ" อันล่าสุด แก้ครบ เขียนวิธีทดสอบใหม่ เปิด PR ใหม่ และ `set_card_pr` เลขใหม่ — ข้อห้าม merge / push main / force-push / deploy คงเดิม.
  - ต่างจากถ้อยคำ ticket: fetch + แตก branch ทำโดย launcher (เหมือนงานปกติที่แตกจาก `baseRef`) ไม่ใช่ให้ Agent ทำเอง — prompt บอก Agent ว่า branch นี้แตกจาก main ล่าสุดของ origin แล้ว.
  - `RUNNER_PROTOCOL` 3 → 4: ตัวรันรุ่นเก่าที่ได้ `pr` MERGED จะ push เข้า branch ของ PR ที่ merge แล้ว (รูปร่าง job ไม่เปลี่ยน). ตอน merge origin/main เลขเป็น 5 → 6 แล้ว เพราะ main ใช้ 4 (ลบ worktree, ticket 20) และ 5 (หยุดรัน + log) ไปก่อน.
  - test: `test/run.test.ts` ("every run", "UAT on staging asked for changes" — รอบใหม่, รันซ้ำทำต่อ, PR ใหม่ merge แล้วกลับ on-staging + รอบสองได้ `-uat2`), `test/remote-run.test.ts` (รอบใหม่บนตัวรันจริงที่ไม่ใช่เครื่องเดิม + รันซ้ำทำต่อ).
