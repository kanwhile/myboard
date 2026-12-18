# 03: run prompt — เขียนวิธีทดสอบ และแก้หลัง UAT ไม่ผ่านใน branch ใหม่

**What to build:** เมื่อฉันกดรัน Agent เขียนวิธีทดสอบบน staging ลง Ticket ก่อนเปิด PR และเมื่อ UAT ไม่ผ่านแล้วฉันกดรันอีกครั้ง Agent แตก branch ใหม่จาก main ล่าสุด แก้ตามที่ฉันขอ แล้วเปิด PR ใหม่ใน Ticket เดิม

Spec: `../spec.md` (user stories 9–11, 22–24, 27)

**Blocked by:** 01 — PR merge แล้วไปทดสอบบน staging ก่อน done

**Status:** ready-for-agent

- [ ] ทุกการรัน: prompt สั่งให้เขียนหัวข้อ "วิธีทดสอบบน staging" จาก acceptance criteria เป็นขั้น "ทำอะไร → ควรเห็นอะไร" ก่อนเปิด PR (บอกช่องทางเขียนหัวข้อที่ Agent ใช้ได้)
- [ ] เมื่อ `card.pr` เป็น `MERGED` และ Ticket อยู่ที่ `in-progress`: prompt สั่ง fetch main ของ origin, แตก branch `<branch เดิม>-uat<n>` (n ถัดจากที่มี), แก้ตาม "ขอแก้จากเจ้าของ" อันล่าสุด, เปิด PR ใหม่ และรายงานด้วย `set_card_pr` — ยังคงข้อห้าม merge / push main / force-push / deploy
- [ ] การรันกรณีนี้ไม่ resume session เดิม และสร้าง worktree ใหม่ (ทั้งเครื่อง server และตัวรัน — ข้อมูลใน job พอให้ตัวรันรู้)
- [ ] PR ใหม่ merge แล้ว Ticket กลับไป on-staging อีกรอบ (พฤติกรรมจาก 01 — ยืนยันด้วย test แบบครบวง)
- [ ] test: prompt ที่ `opencode` ปลอมได้รับ ใน `test/run.test.ts` (และ `test/remote-run.test.ts` ถ้า job เปลี่ยน)

## Comments
