# 02: Tickets ของระบบ + หน้าระบบ

**What to build:** ระบบมี **Ticket** ของตัวเอง ฉันเปิดหน้าระบบ (`#/p/<code>`) เห็นบอร์ด 4 คอลัมน์ ต้องทำ · กำลังทำ · รอรีวิว PR · เสร็จ เพิ่ม Ticket ได้ ลากข้ามคอลัมน์เพื่อเปลี่ยนสถานะ และคลิก Ticket เพื่อดู/แก้รายละเอียด การ์ดบน Command Center แสดง "ความคืบหน้า (n Tickets)" + % และชิป ทำอยู่ / รอทำ / เสร็จ x/n จากข้อมูลจริง

สถานะ Ticket ใช้ state machine ตาม spec (จาก prototype):
```
draft → queued → in-progress → in-review → done
in-progress → unclear → queued
* → *   (เจ้าของเปลี่ยนเองได้เสมอ — บันทึก Activity)
```
Progress = done ÷ Tickets ที่ไม่ใช่ draft · Bucket: ทำอยู่ = in-progress + in-review + unclear, รอทำ = queued, เสร็จ = done

**Blocked by:** 01 — Walking skeleton

**Status:** done

- [x] สร้าง Ticket ได้ ได้ `ref` = `<code>-<n>` ที่ไม่เปลี่ยนตลอดชีวิต พร้อมชื่อ รายละเอียด AC (รายการ + done) priority P1–P3 และ Blocked by
- [x] เปลี่ยนสถานะ Ticket ได้ทุกทางเมื่อเป็นเจ้าของ และทุกการเปลี่ยนถูกบันทึก
- [x] progress และ bucket ที่ REST คืนให้ตรงกับนิยามใน spec (ไม่นับ draft)
- [x] การ์ดบน Command Center แสดงความคืบหน้า (n Tickets), %, ชิป ทำอยู่ / รอทำ / เสร็จ x/n และชิป Draft เมื่อมี
- [x] คลิกการ์ดหรือ "เปิดดู Tickets ›" เปิดหน้าระบบ `#/p/<code>` (URL แชร์ได้, กด Back ได้)
- [x] หน้าระบบ: ส่วนหัว (ชื่อ หมวด รหัส repo กำหนดส่ง อัปเดตล่าสุด stack %), เลือกเฟส/สุขภาพงานจากส่วนหัวได้, แถบขวา ขั้นถัดไป (แก้ได้) · ติดปัญหา (ปุ่มแก้แล้ว) · Milestones (เฟส) · Git
- [x] บอร์ด 4 คอลัมน์ ลาก Ticket ข้ามคอลัมน์แล้วสถานะเปลี่ยนและคงอยู่หลัง reload
- [x] เพิ่ม Ticket ท้ายคอลัมน์ต้องทำ แล้วเข้าคิว (`queued`) ทันที
- [x] คลิก Ticket เปิดหน้าต่างรายละเอียด: AC ติ๊กได้, ผู้วางแผน, ผู้ทำ, priority, Blocked by, เปลี่ยนสถานะเอง
- [x] test ครอบ: สร้าง Ticket, ref ต่อเนื่องต่อระบบ, progress/bucket, เปลี่ยนสถานะโดยเจ้าของ

## Comments

- 2026-12-16 — Implemented. Core rules in `src/core/tickets.ts` (exposed through `createBoard`); REST: `GET|POST /api/projects/:code/tickets`, `GET|PATCH /api/tickets/:ref`. A ref comes from a per-ระบบ counter (`projects.ticket_seq`), so it is never reused. Every status change is stored in `ticket_events` and returned as `ticket.history`. `project.tickets` returns `{ total, active, queued, done, draft, progress }` (drafts not counted in total/progress). Changing a Ticket refreshes the ระบบ's `updatedAt`. Page: card progress + chips, `#/p/<code>` with header, 4-column drag board (drafts listed under ต้องทำ), add-to-queue input, ticket dialog (AC ticks, ผู้ทำ, priority, Blocked by, status, history), right rail ขั้นถัดไป / ติดปัญหา / Milestones / Git. Seed now adds sample Tickets to INV-POS and PAY-GW. Run: `bun run seed && bun start`, open `#/p/INV-POS`; `bun test` (24 tests).
  - Follow-ups: only the owner (REST) changes status today, so any → any is allowed. The agent state machine and "blocked Tickets can't move to in-progress" belong in ticket 04 via MCP. The Git box shows repo + in-progress/in-review refs only; branch, worktree and PR come with tickets 04/11. Ticket timeline and Agent tabs are not built yet.
- 2026-12-16 — After merging ticket 03: owner edits over REST log to the shared Activity (`activity` table, `actor=me`) through `desk.recordActivity`, which is passed into `createBoard`. Logged edits: Ticket created, status moved (`ย้าย REF a → b`), Ticket fields edited (with the AC count), and ระบบ phase, health, ขั้นถัดไป, Blocker and other fields. `updateProject(code, patch, "owner")` logs; agent paths (`log_progress`, `set_health`) do not, so their changes are not logged twice. The ระบบ page has tabs Tickets · ไทม์ไลน์; ไทม์ไลน์ reads `GET /api/activity?project=CODE` and has a note input. `ticket_events` stays as the per-Ticket status history (`ticket.history`, shown in the dialog). Activity is the feed; history is the Ticket's own record for the state machine in ticket 04. UI is hand-written for now; ticket 15 moves it to Web Awesome.
- 2026-12-16 — Code review fixes. The ระบบ page has a third tab, **Agent** (spec story 37): the Agents whose heartbeat names this ระบบ or that hold one of its Tickets in progress / in review, with role, status, heartbeat and current task; it updates live from `agent.changed`. Milestones are kit `wa-button`s (ADR-0004) with the same checklist look. Checked in a browser, light and dark.
- 2026-12-17: The centred Ticket dialog became a drawer opened by its own route, `#/p/<code>/<ref>`.
  - The ระบบ page stays underneath with the open card marked. The Ticket opens in a `wa-drawer` (`placement="end"`): full height, flush with the right edge, over a backdrop, like the reference the owner chose.
  - Before settling on the drawer, a split view was tried (board and panel side by side). The owner chose "show it as a dialog".
  - ✕, Esc, a click on the backdrop and Back all close it. They go back through history when the owner came from the ระบบ page. The URL opens a Ticket directly.
  - A Ticket ref in the คิว opens its drawer.
  - **Panel, top to bottom**:
    - A bar with a breadcrumb (ระบบ / ref / status), copy link and ✕.
    - A large title, in a textarea that grows to fit and stays one line.
    - Properties as icon · label · value rows: สถานะ, Priority, ผู้ทำ, ผู้วางแผน, Blocked by, PR. The controls have no border until hover or focus.
    - **The run box**.
    - รายละเอียด, with attachments shown as tiles and a ＋ tile.
    - Tabs: AC (rows, with an x/y progress ring), Agent (step, branch, PR, write-back) and ประวัติ. The panel keeps its scroll and the open tab when it re-renders.
  - **Run box**: the owner's steer was that this page is for pressing run and for copying the command to run it yourself.
    - ต้องทำ: a large **▶ รัน** button (the same pick as before). It is disabled while blocked, and the box then turns to the warning colour and links the refs it waits on.
    - Every other status that has not finished: `/pick-task <ref>` with a copy button and a hint for that state (a dropped session, a fix for conflicts or review comments, or "answer at รอคุณ first").
    - A draft shows the approve button.
  - Paste/drop to attach and live updates run in the drawer. The drawer has its own render guard, so a live change waits while one of its fields has focus. Paste is ignored while another dialog or the lightbox is open.
- 2026-12-17: Merged main (ticket 18 run from Ticket, multi-machine runs) into the drawer. Its run box now leads with the real **รัน**: `runButton`, size l. That button starts OpenCode in the background (ADR-0006) and asks for a machine or a repo path when needed. `runStatus` shows where the latest run stands, including a lost connection to a machine. Below it is the "copy and run yourself" part: `/pick-task <ref>`, or the run's own session command (`runCommand`) once a run exists, plus หยิบไปรันเอง for a queued Ticket. The Agent tab keeps step, branch, PR and write-back.
