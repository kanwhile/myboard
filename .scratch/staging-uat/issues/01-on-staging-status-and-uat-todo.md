# 01: PR merge แล้วไปทดสอบบน staging ก่อน done

**What to build:** เมื่อ PR ของ Ticket merge (ใน GitHub หรือฉันติ๊ก todo รีวิว) และระบบมีลิงก์ staging บอร์ดย้าย Ticket ไป "ทดสอบบน staging" และเปิด todo ให้ฉันทดสอบ พร้อมลิงก์ staging และวิธีทดสอบ ฉันกด "ผ่าน" แล้ว Ticket เป็น done หรือ "ขอแก้" แล้ว Ticket กลับไปกำลังทำพร้อมความเห็นของฉัน ระบบที่ไม่มีลิงก์ staging ปิดเป็น done เหมือนเดิม

Spec: `../spec.md` (user stories 1–8, 12–16, 20–21, 28–31)

**Blocked by:** —

**Status:** done

- [x] สถานะ `on-staging` (ป้าย "ทดสอบบน staging") ระหว่าง `in-review` กับ `done` — schema รับสถานะใหม่, `AGENT_MOVES` มี `on-staging: []`, Agent ย้ายเข้า/ออกผ่าน MCP ถูกปฏิเสธ
- [x] ทั้งสองทางที่ merge ปิด Ticket (pr-sync และติ๊ก todo รีวิว) ใช้ฟังก์ชันเดียวที่ตัดสินจาก `links.staging`: มี → `on-staging` + todo UAT, ว่าง → `done`
- [x] todo UAT: ชนิด `approve`, source ของตัวเอง, `once`, title `ทดสอบบน staging · <ref> <ชื่อ>`, `where.url` = ลิงก์ staging, detail = หัวข้อ "วิธีทดสอบบน staging" หรือคำเตือน "ไม่มีวิธีทดสอบ — ทดสอบตาม acceptance criteria"
- [x] หัวข้อ "วิธีทดสอบบน staging" ใน `SECTION`; Agent เขียนได้ด้วยช่องทางเขียนหัวข้อที่มีอยู่; ไม่บังคับ
- [x] ผ่าน → `done`; ขอแก้ → ความเห็นลงหัวข้อ "ขอแก้จากเจ้าของ" + `in-progress` — เฉพาะเมื่อ Ticket ยังอยู่ที่ `on-staging`
- [x] เจ้าของย้าย Ticket ออกจาก `on-staging` ด้วยมือ → todo UAT ที่เปิดอยู่ถูกปิด
- [x] Activity: "<ref> → ทดสอบบน staging", "UAT ผ่าน", "UAT ขอแก้"
- [x] ข้อความ "ผ่าน" ใน todo รีวิว PR บอกว่าจะไปทดสอบบน staging (ระบบที่ไม่มี staging ปิดเป็น done)
- [x] ADR-0008 (done = ผ่าน UAT · ลิงก์ staging ว่าง = ข้าม UAT · merge = ขึ้น staging) และคำ "ทดสอบบน staging (UAT)" ใน GLOSSARY; ชี้ ADR ใหม่ใน AGENTS.md
- [x] test ผ่าน HTTP: `test/pr-sync.test.ts`, `test/tracker.test.ts` (และ `test/inbox.test.ts` ถ้าเหมาะ)

## Comments

- 2026-12-19 — Status `on-staging` in `TICKET_STATUSES` (`src/core/domain.ts`, no migration: `tickets.status` has no CHECK), `AGENT_MOVES["on-staging"] = []` and the heading `SECTION.uatSteps` ("วิธีทดสอบบน staging"). Both merge paths go through `closeMerged` in `src/core/tracker.ts`: `links.staging` set → `on-staging` + Activity "<ref> → ทดสอบบน staging" + the UAT todo (`fileUat`, source `UAT = "uat"`, `once`; `where.url` when the link is http(s), else `where.place`); empty → `done`. The UAT todo is filed by the board through the new `inbox.fileForBoard` (no Agent, never blocking); `inbox.dismiss(id, answer)` closes a todo with a reason. Its `onResolved` handler: ผ่าน → done + "UAT ผ่าน"; ขอแก้ → `ขอแก้จากเจ้าของ` gets `UAT บน staging (PR #n): <words>`, Ticket → in-progress + "UAT ขอแก้" — only while still `on-staging`. A `board.changes` subscription in the tracker dismisses an open UAT todo when its Ticket is updated to any status other than `on-staging`. Review todo detail now says a pass goes to staging. Docs: ADR-0008, GLOSSARY "ทดสอบบน staging (UAT)", AGENTS.md. Tests: `test/tracker.test.ts` ("ทดสอบบน staging (on-staging)"), `test/pr-sync.test.ts` ("a merged PR of a ระบบ with a staging link").
  - The owner moving to `done` by hand also writes the generic "ย้าย <ref> … → …" Activity line (as before); merge → on-staging logs both "ย้าย POS-1 in-review → on-staging" and "POS-1 → ทดสอบบน staging".
  - `summarize` counts `on-staging` as ทำอยู่; a Ticket Blocked by one on staging keeps waiting until it is done.
  - 2026-12-19 (review fix) — the UAT `onResolved` handler branches on `verdict.approved` like the review-PR one, never on the answer text: ผ่าน with a comment is done, not ขอแก้. ขอแก้ also records the fix round's branch on the Ticket (`uatBranch`, see 03); `closeMerged` and any move to `done` clear it. Test: "ผ่าน with a comment still closes the Ticket as done".
  - Follow-ups: 02 — `ticket_runs.cleanup` still needs `done`; switch to "PR MERGED" whatever the status. 03 — after UAT ขอแก้ the Ticket is `in-progress` with `card.pr.state === "MERGED"` (same PR number) and the newest `ขอแก้จากเจ้าของ` body starts with `UAT บน staging (PR #n):`; `src/core/runner.ts` already allows running an in-progress Ticket. 04 — `public/app.ts` has only the `STATUS_LABEL` entry ("ทดสอบบน staging"); the project-page `COLUMNS` and the คิว tab (`queue()` in the tracker) do not show `on-staging` Tickets yet, and the ticket page shows the new heading like any other section.
