# 05: เครื่องที่รัน restart หรือหลุด แล้วบอร์ดไม่เข้าใจผิด

**What to build:** ตัวรัน restart, เครื่องหลับ หรือเครือข่ายหลุดกลางการรัน งานยังเดินต่อและบอร์ดรู้ผลเมื่อเครื่องกลับมา ระหว่างนั้นฉันเห็นว่าการรัน "ขาดการติดต่อ" ไม่ใช่ "จบ"

**Blocked by:** 04 — กดรันให้ไปทำที่เครื่องอื่น

**Status:** done

- [x] ตัวรันเก็บการรันที่ยังไม่จบ (pid, session, worktree, log) เป็นไฟล์; เริ่มใหม่แล้วรับช่วงดูต่อ และตรวจว่า pid ยังเป็นการรันเดิมด้วย session id แบบที่บอร์ดทำ
- [x] การรันที่จบตอนต่อบอร์ดไม่ได้ ถูกรายงานเมื่อกลับมาต่อได้ (ส่งซ้ำได้โดยผลไม่เปลี่ยน)
- [x] การรันของเครื่องที่ไม่ได้ต่ออยู่มีสถานะ `lost` ใน `run` ของ Ticket หน้าเว็บแสดง "ขาดการติดต่อกับเครื่อง X ตั้งแต่ …"; กลับมาต่อแล้วเป็น running / ended ตามจริง
- [x] ระบบที่มีการรัน `lost` ยังนับว่ามีงานรันอยู่ (รันงานที่สองไม่ได้)
- [x] ถอดเครื่องที่มีการรันค้าง: การรันนั้นปิดเป็นล้มเหลวพร้อมเหตุผล "เครื่องถูกถอด" และมี Activity; Ticket ที่ยัง `in-progress` รันใหม่บนเครื่องอื่นได้ด้วย session และ worktree ใหม่ — คำยืนยันตอนถอดเครื่องบอกว่างานที่ยังไม่ push บนเครื่องนั้นจะไม่ตามมา
- [x] การรันที่จบระหว่างที่บอร์ดปิดอยู่ ถูกรายงานเมื่อบอร์ดกลับมา
- [x] test ผ่าน HTTP: ฆ่าตัวรันกลางการรันแล้วเปิดใหม่, ปิดบอร์ดแล้วเปิดใหม่, ถอดเครื่องกลางการรัน

## Comments

- 2026-12-17 — Board: `lost` + `lostSince` in `latestRunOf` (`src/core/runs.ts`, rule `seenWithin` in `src/core/machine-domain.ts`); `src/core/runner.ts` follows `machine.changed` (re-publishes the Tickets running there) and `machine.removed` (`machineRemoved`: closes its runs as failed "เครื่องถูกถอด", calls off a job waiting for it). Runner: `resumeRuns` / `reportEnd` in `src/runner/jobs.ts`, started once from `run()` in `src/runner/cli.ts`; reads `runner-runs.json`. Page: `runStatus` / `canRun` in `public/queue.ts`, remove confirm in `public/machines.ts`. Tests: `test/lost-contact.test.ts` (real runner killed with SIGKILL, board `restart({ port, down })`, removal). Protocol stays 2 (no new route).
  - Follow-ups: a runner that comes back without its `runner-runs.json` (data folder purged) leaves the run "running" until the owner removes the machine; removing a machine cannot stop OpenCode still running there (its runner only gets 401); the page section was not driven in a browser, only bundled; `test/lost-contact.test.ts` repeats the machine helpers of `test/remote-run.test.ts` (kept apart to stay out of ticket 06's way) — worth one shared helper file.
