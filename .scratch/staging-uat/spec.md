# ทดสอบบน staging (UAT)

Status: ready-for-agent

คำศัพท์: `GLOSSARY.md` · การตัดสินใจ: ADR-0008 (เขียนใน ticket 01)

## Problem Statement

ตอนนี้ Ticket ปิดเป็น done ทันทีที่ PR merge — บอร์ดถือว่า "merge แล้ว = เสร็จ" แต่โค้ดที่ผ่านรีวิวและ CI ยังไม่เคยถูกเจ้าของลองใช้งานจริงบน staging เลย Ticket ที่ done จึงอาจยังใช้งานไม่ได้ และถ้าเจอปัญหาหลัง merge ก็ไม่มีที่บันทึก ไม่มีทางส่งกลับให้ Agent แก้ในบริบทเดิม และ worktree ก็ถูกลบไปแล้ว

## Solution

เพิ่มสถานะ **ทดสอบบน staging** (`on-staging`) ระหว่าง `in-review` กับ `done`: เมื่อ PR merge บอร์ดย้าย Ticket ไป `on-staging` และเปิด todo "ทดสอบบน staging" ให้เจ้าของ พร้อมลิงก์ staging ของระบบและวิธีทดสอบที่ Agent เขียนไว้ เจ้าของกด **ผ่าน** → done หรือ **ขอแก้** → Ticket เดิมกลับไปกำลังทำ แล้วกดรันให้ Agent แก้ใน branch ใหม่และ PR ใหม่ ระบบที่ไม่มีลิงก์ staging ทำงานแบบเดิม (merge → done)

`done` จึงแปลว่า "เจ้าของลองใช้งานบน staging แล้วผ่าน" ไม่ใช่แค่ "merge แล้ว"

## User Stories

1. As a เจ้าของ, I want Ticket ที่ PR merge แล้วไปอยู่ที่ "ทดสอบบน staging" แทน done, so that done แปลว่าใช้งานได้จริง
2. As a เจ้าของ, I want todo "ทดสอบบน staging · <ref> <ชื่อ>" ใน "รอคุณ" ทันทีที่ merge, so that ไม่ลืมทดสอบ
3. As a เจ้าของ, I want todo นั้นมีลิงก์ staging ของระบบ, so that กดเปิดไปทดสอบได้เลย
4. As a เจ้าของ, I want todo นั้นแสดงวิธีทดสอบเป็นขั้น ๆ (ทำอะไร → ควรเห็นอะไร), so that ทดสอบได้โดยไม่ต้องอ่าน PR
5. As a เจ้าของ, I want เห็นคำเตือนใน todo เมื่อ Agent ไม่ได้เขียนวิธีทดสอบ, so that รู้ว่าต้องทดสอบตาม acceptance criteria เอง
6. As a เจ้าของ, I want กด "ผ่าน" แล้ว Ticket เป็น done, so that ปิดงานด้วยการกดครั้งเดียว
7. As a เจ้าของ, I want กด "ขอแก้" พร้อมเขียนว่าเจออะไร แล้ว Ticket กลับไปกำลังทำ, so that ส่งงานกลับได้ในที่เดียว
8. As a เจ้าของ, I want ความเห็นที่ขอแก้ไปอยู่ในหัวข้อ "ขอแก้จากเจ้าของ" ของ Ticket, so that Agent อ่านได้ตอนรันรอบหน้า
9. As a เจ้าของ, I want กดรัน Ticket ที่ UAT ไม่ผ่าน แล้ว Agent แตก branch ใหม่จาก main ล่าสุดและเปิด PR ใหม่, so that ไม่ต้องสร้าง Ticket ใหม่เพื่อแก้
10. As a เจ้าของ, I want Ticket แสดง PR ใหม่หลังแก้ และ PR เดิมยังอยู่ใน Activity, so that ตามประวัติได้ใน ref เดียว
11. As a เจ้าของ, I want PR ใหม่ที่ merge แล้วพา Ticket กลับมาที่ "ทดสอบบน staging" อีกรอบ, so that ทุกการแก้ผ่าน UAT เสมอ
12. As a เจ้าของ, I want ติ๊ก todo "รีวิวและ merge PR" หลัง merge แล้วได้ผลเหมือน merge ใน GitHub (ไป on-staging), so that ทั้งสองทางให้ผลเดียวกัน
13. As a เจ้าของ, I want ข้อความใน todo รีวิว PR บอกว่าผ่านแล้วจะไปทดสอบบน staging, so that รู้ว่างานยังไม่จบตอน merge
14. As a เจ้าของ, I want ระบบที่ไม่มีลิงก์ staging ปิด Ticket เป็น done ทันทีที่ merge เหมือนเดิม, so that ระบบที่ไม่มี staging (เครื่องมือในเครื่อง, library) ไม่ติดค้าง
15. As a เจ้าของ, I want ใส่ลิงก์ staging ให้ระบบเมื่อไหร่ Ticket ที่ merge หลังจากนั้นก็เข้า UAT, so that เปิดใช้ด้วยการกรอกลิงก์อย่างเดียว
16. As a เจ้าของ, I want Ticket ที่ done ไปก่อนหน้านี้คงเป็น done, so that ไม่ต้องไล่ทดสอบงานเก่า
17. As a เจ้าของ, I want หน้าคิวมีคอลัมน์ "ทดสอบบน staging" ระหว่าง "รีวิว" กับ "เสร็จ", so that เห็นว่างานไหนรอทดสอบ
18. As a เจ้าของ, I want การ์ดในคอลัมน์นั้นแสดงลิงก์ staging และเลข PR, so that เปิดทดสอบได้จากหน้าคิว
19. As a เจ้าของ, I want หน้า Ticket แสดงหัวข้อ "วิธีทดสอบบน staging", so that อ่านวิธีทดสอบได้นอก todo ด้วย
20. As a เจ้าของ, I want เป็นคนเดียวที่ย้าย Ticket ออกจาก "ทดสอบบน staging", so that Agent ปิดงานที่ยังไม่ผ่าน UAT เองไม่ได้
21. As a Agent, I want ถูกปฏิเสธเมื่อพยายามย้าย Ticket เข้าหรือออกจาก on-staging, so that รู้ว่าเป็นสิทธิ์ของเจ้าของ
22. As a Agent ที่ลงมือทำ, I want run prompt บอกให้เขียนหัวข้อ "วิธีทดสอบบน staging" จาก acceptance criteria ก่อนเปิด PR, so that เจ้าของมีขั้นทดสอบที่กดตามได้
23. As a Agent ที่ลงมือทำ, I want run prompt บอกเมื่อ PR เดิม merge แล้วและเจ้าของขอแก้ ให้แตก branch ใหม่ (`<branch เดิม>-uat2`, `-uat3`, …) จาก main ล่าสุด, so that ไม่พยายามแก้ใน branch ที่ merge ไปแล้ว
24. As a Agent ที่ลงมือทำ, I want รายงาน PR ใหม่ผ่าน `set_card_pr` แบบเดิม, so that ไม่ต้องเรียนรู้ API ใหม่
25. As a เจ้าของ, I want worktree ของ Ticket ถูกลบทันทีที่ PR merge แม้ Ticket ยังอยู่ที่ on-staging, so that ไม่มี worktree ของ branch ที่ใช้ต่อไม่ได้ค้างอยู่
26. As a เจ้าของ, I want ตัวรันบนเครื่องอื่นลบ worktree ของ Ticket ที่ PR merge แล้วเช่นกัน, so that ทุกเครื่องทำเหมือนกัน
27. As a เจ้าของ, I want การรันรอบแก้หลัง UAT เริ่ม session ใหม่ใน worktree ใหม่, so that ไม่พยายาม resume session ที่ worktree หายไปแล้ว
28. As a เจ้าของ, I want Activity บันทึก "<ref> → ทดสอบบน staging", "UAT ผ่าน", "UAT ขอแก้", so that เห็นเส้นทางของ Ticket
29. As a เจ้าของ, I want todo UAT ถูกเปิดครั้งเดียวต่อการ merge หนึ่งครั้ง, so that ไม่มี todo ซ้ำ
30. As a เจ้าของ, I want ถ้าย้าย Ticket ออกจาก on-staging เองด้วยมือ todo UAT ที่ค้างถูกปิดตาม, so that "รอคุณ" ไม่มีของค้างที่ไม่มีความหมายแล้ว
31. As a เจ้าของ, I want อ่านใน GLOSSARY และ ADR ว่าทำไม done ถึงหมายถึงผ่าน UAT, so that เข้าใจการตัดสินใจภายหลัง

## Implementation Decisions

- **State machine ของ Ticket**: เพิ่ม `on-staging` (ป้าย "ทดสอบบน staging") ระหว่าง `in-review` กับ `done`
  ```
  in-review --(PR merged, ระบบมี links.staging)--> on-staging
  in-review --(PR merged, links.staging ว่าง)--> done
  on-staging --(เจ้าของ: UAT ผ่าน)--> done
  on-staging --(เจ้าของ: UAT ขอแก้)--> in-progress
  ```
  `AGENT_MOVES` ได้แถว `on-staging: []` — Agent ไม่มีทางเข้าหรือออก
- **จุดที่ merge ปิด Ticket** (ทั้ง pr-sync เมื่อ GitHub บอกว่า merge และการติ๊ก todo รีวิวของเจ้าของ) ไปผ่านฟังก์ชันเดียวใน tracker ที่ตัดสินปลายทางจาก `links.staging` ของระบบ: มีลิงก์ → `on-staging` + เปิด todo UAT, ว่าง → `done`
- **Todo UAT**: ชนิด `approve`, `source` ใหม่ (เช่น `uat`), ผูก Ticket, `once: true`, title `ทดสอบบน staging · <ref> <ชื่อ>`, `where.url` = ลิงก์ staging, detail = เนื้อหาหัวข้อ "วิธีทดสอบบน staging" หรือคำเตือน "ไม่มีวิธีทดสอบ — ทดสอบตาม acceptance criteria" เมื่อไม่มีหัวข้อนั้น — เปิดโดยบอร์ด (เจ้าของของ todo คือบอร์ด ไม่ใช่ Agent)
- **ผลของ todo UAT** (ผ่าน `inbox.onResolved` แบบเดียวกับรีวิว PR): อนุมัติ → `done`; ขอแก้ → เขียนความเห็นในหัวข้อ "ขอแก้จากเจ้าของ" แล้ว `in-progress` — ทำเฉพาะเมื่อ Ticket ยังอยู่ที่ `on-staging`
- เจ้าของย้าย Ticket ออกจาก `on-staging` ด้วยมือ → todo UAT ที่ยังเปิดถูกปิด
- **หัวข้อใหม่ใน Ticket**: "วิธีทดสอบบน staging" (เพิ่มใน `SECTION`) Agent เขียนผ่านช่องทางเขียนหัวข้อที่มีอยู่ ไม่บังคับ — การย้ายเข้า in-review ไม่ถูกปฏิเสธเมื่อไม่มี
- **PR หลายใบต่อ Ticket**: `card.pr` ยังเป็นใบเดียว — `set_card_pr` ด้วยเลขใหม่แทนที่ของเดิม และ Activity บันทึกการเปิด PR ใหม่ (พฤติกรรมเดิม) ไม่เพิ่ม schema
- **ลบ worktree**: เงื่อนไขเปลี่ยนจาก "done และ PR MERGED" เป็น "PR MERGED" ไม่ว่าสถานะ (ยังคงไม่ลบระหว่างที่การรันของ Ticket นั้นยังทำงาน) ใช้กับเครื่อง server และคำตอบ `GET /api/runner/cleanup` ของตัวรัน — สัญญาบอร์ด↔ตัวรันไม่เปลี่ยนรูป จึงไม่ต้องขึ้นเลข protocol (ตรวจอีกครั้งตอนทำ)
- **Run prompt**: (1) ทุกการรัน: ก่อนเปิด PR เขียนหัวข้อ "วิธีทดสอบบน staging" จาก acceptance criteria เป็นขั้น "ทำอะไร → ควรเห็นอะไร" (2) เมื่อ `card.pr` เป็น `MERGED` และ Ticket อยู่ที่ in-progress: fetch main ของ origin, แตก branch `<branch เดิม>-uat<n>`, แก้ตาม "ขอแก้จากเจ้าของ" อันล่าสุด, เปิด PR ใหม่ และรายงานด้วย `set_card_pr` — การรันนี้ไม่ resume session เดิม (worktree ถูกลบแล้ว)
- **ข้อความใน todo รีวิว PR**: ส่วน "ผ่าน" เปลี่ยนเป็น "ผ่าน = merge ใน GitHub แล้วบอร์ดย้าย <ref> ไปทดสอบบน staging (ระบบที่ไม่มี staging ปิดเป็น done)"
- **หน้าเว็บ**: หน้าคิวมีคอลัมน์ "ทดสอบบน staging" ระหว่าง "รีวิว" กับ "เสร็จ"; การ์ดแสดงลิงก์ staging และเลข PR; หน้า Ticket แสดงหัวข้อใหม่เหมือนหัวข้ออื่น — component ใช้ Web Awesome ตาม ADR-0004
- **เอกสาร**: ADR-0008 (done = ผ่าน UAT; ลิงก์ staging ว่าง = ข้าม UAT; merge = ขึ้น staging) และคำ "ทดสอบบน staging (UAT)" ใน GLOSSARY
- ไม่ย้อนแก้ข้อมูล: Ticket ที่ done อยู่แล้วคงเดิม ไม่มี migration นอกจากที่ schema ต้องรับสถานะใหม่

## Testing Decisions

- test ทดสอบพฤติกรรมที่มองเห็นจากภายนอกผ่าน HTTP เท่านั้น (REST ของเจ้าของ, MCP ของ Agent, หน้าเว็บที่บอร์ดส่ง, prompt ที่ OpenCode ปลอมได้รับ) ไม่เรียกฟังก์ชันภายในตรง ๆ
- **Board Core / tracker / pr-sync**: บอร์ดชั่วคราว + `gh` ปลอม — merge แล้วไป on-staging เมื่อมีลิงก์ / done เมื่อไม่มี, todo UAT มีลิงก์และวิธีทดสอบหรือคำเตือน, ผ่าน → done, ขอแก้ → in-progress + หัวข้อขอแก้, ติ๊กรีวิวได้ผลเท่า merge, todo ไม่ซ้ำ, ย้ายมือปิด todo — ต้นแบบ `test/pr-sync.test.ts`, `test/tracker.test.ts`, `test/inbox.test.ts`
- **สิทธิ์ของ Agent**: MCP ย้ายเข้า/ออก on-staging ถูกปฏิเสธ — ต้นแบบ `test/tracker.test.ts`
- **ลบ worktree**: Ticket ที่ on-staging + PR merged ถูกลบ worktree ทั้งเครื่อง server และตัวรันจริงที่รันเป็น process — ต้นแบบ `test/run.test.ts`, `test/remote-run.test.ts`
- **Run prompt**: prompt ที่ `opencode` ปลอมได้รับมีคำสั่งเขียนวิธีทดสอบ และในกรณี PR merged + ขอแก้ มีคำสั่งแตก branch `-uat<n>` และไม่ resume session — ต้นแบบ `test/run.test.ts`
- **หน้าเว็บ**: หน้าที่บอร์ดส่งมีคอลัมน์และป้ายสถานะใหม่ — ต้นแบบ `test/page.test.ts`

## Out of Scope

- Agent ทดสอบ staging อัตโนมัติ (e2e / browser) — ทำภายหลัง
- อ่านสถานะ deploy จาก GitHub Deployments หรือ CI — ตอนนี้ถือว่า merge = ขึ้น staging
- ทดสอบเป็นรอบ release ที่รวมหลาย Ticket
- กฎ Attention ใหม่สำหรับ Ticket ที่ค้าง on-staging (todo ใน "รอคุณ" พอแล้ว)
- แก้ skill pick-task / run-task-queue
- ผูกกับเฟส "Testing / UAT" ของระบบ
- เก็บประวัติ PR หลายใบเป็น schema

## Further Notes

แตกเป็น ticket ใน `issues/`: 01 สถานะ + todo UAT + ADR/GLOSSARY/ข้อความรีวิว · 02 ลบ worktree เมื่อ merge · 03 run prompt · 04 หน้าเว็บ — 02, 03, 04 Blocked by 01 และทำขนานกันได้
