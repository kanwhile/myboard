# 09: ปลุก Agent

**What to build:** เมื่อฉันปิด todo ที่ Agent หยุดรอ หรือส่งแผนกลับให้แก้ บอร์ดปลุก Agent ตัวนั้นให้ทำต่อทันที — OpenBot ผ่าน `openbot-cli run <agent> <ข้อความ> --id <key>` ส่วน Agent ที่ไม่มีช่องทางปลุกใช้ `get_request` เช็กเอง

**Blocked by:** 05 — แผนจาก OpenBot, 06 — รอคุณ (Inbox)

**Status:** done

- [x] Agent มีการตั้งค่าช่องทางปลุก (dispatch) และชื่อ agent ปลายทาง
- [x] ปิด todo blocking ของ Agent ที่มี dispatch → เรียก `openbot-cli run` ด้วยข้อความที่บอกว่าเรื่องไหนเสร็จ และ id ที่ไม่ซ้ำต่อเหตุการณ์
- [x] ส่งแผนกลับให้แก้ → เรียก `openbot-cli run` พร้อมความเห็น
- [x] ผลการปลุก (สำเร็จ / ล้มเหลว + เหตุผล) บันทึกใน Activity; ล้มเหลวไม่ทำให้การปิด todo ล้ม
- [x] Agent ที่ไม่มี dispatch ไม่ถูกเรียก
- [x] test ครอบ: ใช้ตัวปลุกปลอมที่ตรวจได้ว่าถูกเรียกด้วยอะไร

## Comments

- 2026-12-16 — Implemented in `src/core/waker.ts` (`createWaker`, wired in `src/server.ts`). It listens to `inbox.onResolved` (blocking todos that have an Agent) and to the `plan.revising` change. It runs `[...dispatch, <message>, "--id", <key>]` with `Bun.spawn` and an argv array, with no shell. Keys are `todo-<id>` (a todo closes once) and `plan-<id>-<updatedAt ms>` (one per send-back). The message names the todo or plan, the answer or comment, the ระบบ / Ticket, and the tool to call next (`get_request(id)` / `get_plan(id)` + `revise_plan`). The command runs in the background, so the resolve or send-back response never waits for it and never fails because of it. The outcome goes to Activity through the new `desk.recordWake`: actor `me`, tied to the Agent, text starting with `⏰`. The possible outcomes are `ปลุก X แล้ว (key)`, `ปลุก X ไม่สำเร็จ (key): exit n: <stderr tail>`, `ไม่พบคำสั่ง …`, and, if the command is still running after `wakeTimeoutMs` (default 30 s), `… — คำสั่งยังทำงานอยู่`. The process is left running, and a later non-zero exit is logged too. Agents with no dispatch, revoked Agents and non-blocking todos are not woken. The dispatch setting is the argv prefix from 13, so the target agent name is its last word. New `PATCH /api/agents/:id { dispatch: string[] | null }` (only `dispatch` is accepted). The Agents page card shows ช่องทางปลุก with ตั้ง / แก้ช่องทางปลุก (a kit `ask` dialog where words are split on spaces, with no quoting) and ปิดการปลุก. Tests: `test/wake.test.ts` (10, HTTP + MCP, a fake `openbot-cli` that records its argv). I checked in a real browser against a seeded server with a fake CLI: set the dispatch on the Agents page, ticked the todo on รอคุณ, and saw the `⏰ ปลุก OpenBot แล้ว (todo-1)` line in ความเคลื่อนไหว with the expected argv. No schema change: the `dispatch` column comes from 13.
  - Follow-ups: the wake runs on every blocking todo that closes, even when other blocking todos remain (the message lets the Agent check). Paths with spaces can't be typed in the page dialog, but they work through the API. A server started by launchd may not have `openbot-cli` on PATH; 13 stores the absolute path, and a failure shows as `ไม่พบคำสั่ง` in Activity.
- 2026-12-16 — Code review fixes. Two fixes. (1) The waker keeps its in-flight wake-ups; `server.stop()` calls `waker.stop()`, which stops waiting (the commands keep running, like a timeout) and logs nothing more, so "Cannot use a closed database" no longer appears in `test/wake.test.ts`. `stop()` is idempotent. (2) An Agent is woken only when the todo closed was its last open blocking todo (spec story 67), via `inbox.isBlocked`. Tests: `test/wake.test.ts` (stop during a wake-up; two blocking todos).
