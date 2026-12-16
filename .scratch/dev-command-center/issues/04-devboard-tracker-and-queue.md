# 04: Tracker `devboard` + หน้าคิว

**What to build:** บอร์ดทำหน้าที่เป็น tracker ของ `/run-task-queue` และ `/pick-task` ได้: Agent อ่านคิว อ่าน Ticket เปลี่ยนสถานะ รายงานความคืบหน้า และผูก PR ผ่าน MCP ฉันเปิดแท็บ **คิว** แล้วเห็น session ที่กำลังรันพร้อมแถบขั้นตอนของ `pick-task`, Ticket ในคิวเรียงตาม priority (ใบที่ถูกบล็อกจางและบอกว่ารออะไร), และ PR ที่รอรีวิว

**Blocked by:** 02 — Tickets ของระบบ + หน้าระบบ, 03 — Agent + MCP endpoint + Activity, 15 — ย้ายหน้าเว็บมาใช้ Web Awesome

**Status:** done

- [x] `list_cards(status, project?)` คืน Ticket ตามสถานะ; สำหรับ `queued` เรียง priority แล้วลำดับที่อนุมัติ และข้าม Ticket ที่ถูกบล็อก
- [x] Ticket ถูกบล็อกเมื่อมี ref ใน Blocked by ที่ยังไม่ done; ปลดบล็อกอัตโนมัติเมื่อ Ticket ต้นทาง done
- [x] `get_card(ref)` คืนรายละเอียด AC Blocked by ครบพอให้ `pick-task` สร้าง `task.md`
- [x] `set_card_status(ref, status)` จาก Agent ต้องเป็นไปตาม state machine; ทางที่ผิดหรือหยิบ Ticket ที่ถูกบล็อก → ถูกปฏิเสธ
- [x] Agent รายงาน branch, worktree, herdr tab, ขั้นตอน `pick-task` (worktree → TDD → แก้โค้ด → verify → เปิด PR → self-review → CI), บัญชี/โมเดล และ PR (เลข + สถานะ OPEN / DIRTY / CHANGES_REQUESTED / MERGED) ได้
- [x] `get_card_pr(ref)` คืน PR และสถานะ
- [x] แท็บคิว: กำลังรันอยู่ (แถบขั้นตอน), ในคิว (priority, ผู้วางแผน, Blocked by), รอรีวิว PR (บอกว่ารอบหน้าคิวจะทำอะไร)
- [x] ปุ่ม "หยิบ Ticket นี้" และลากจาก ต้องทำ → กำลังทำ ในหน้าระบบ บันทึกคำสั่ง `/pick-task <ref>` และแสดงคำสั่งให้คัดลอก
- [x] การ์ด Ticket ที่กำลังทำในหน้าระบบแสดงแถบขั้นตอน และกล่อง Git แสดง branch / worktree / PR ของระบบ
- [x] test ครอบ: เรียงคิว, Blocked by, state machine ของ Agent, รายงานขั้นตอนและ PR

## Comments

- 2026-12-16 — Implemented. Rules live in `src/core/tracker.ts` (Board Core); MCP adapter `src/http/mcp-tracker.ts`; owner REST `src/http/tracker-rest.ts`; page `public/queue.ts`. Schema: one migration appended to `src/db.ts` adds `tickets.branch / worktree / tab / step / model / pr_number / pr_state / pr_url`. Tests: `test/tracker.test.ts` (19, over MCP + REST). Checked in a real browser: the คิว tab, pick from the queue / the Ticket dialog / a drag to กำลังทำ (refused while blocked, allowed after the blocker is done), live step bar and the `pr.opened` toast.
  - **MCP tools (group `tracker`) for tickets 07 and 11.** Every result is `structuredContent`; errors are `isError` with `{ error: { kind, message } }` (`invalid` · `not-found` · `conflict` · `forbidden`).
    - `list_cards({ status, project? })` → `{ cards: Ticket[] }`. `status` is one of `draft · queued · in-progress · in-review · unclear · done`. For `queued`, cards are sorted by priority (P1 first), then by approval order (the latest move into `queued` in `ticket_events`), and blocked Tickets are left out. The first card is the next one to pick. Other statuses come oldest first.
    - `get_card({ ref })` → `{ card: Ticket, project: { code, name, repo, nextFocus }, blockedBy: [{ ref, title, status }] }`.
    - `set_card_status({ ref, status })` → `{ card }`. Agent moves: `queued → in-progress` (refused with `conflict` while blocked; sets `by` to the Agent's name if empty; Agent → working), `in-progress → in-review | unclear`, `in-review → done`. The same status again is a no-op. Every other move is `conflict`. `done` is `authorize(agent, "phase-or-close")`. A `write-confirm` token gets `{ card, confirmation }` instead: an open `approve` todo with `source = "set_card_status:done"`. The Ticket closes when the owner approves it. If the owner asks for changes, it stays `in-review`. A `read` token gets `forbidden`.
    - `report_card({ ref, branch?, worktree?, tab?, model?, step? })` → `{ card }`. `step` is one of `worktree · tdd · code · verify · open-pr · self-review · ci` (`PICK_STEPS` in `src/core/domain.ts`). A new step is logged to Activity as `REF: ขั้นตอน n/7 <label>`.
    - `set_card_pr({ ref, number, state, url? })` → `{ card }`. `state` is one of `OPEN · DIRTY · CHANGES_REQUESTED · MERGED`. A new PR number publishes `pr.opened` with a toast. A state change is logged to Activity.
    - `get_card_pr({ ref })` → `{ ref, status, pr: { number, state, url } | null }`.
  - **Ticket** now also has `branch`, `worktree`, `tab`, `model` (strings, `""` until reported), `step` (`PickStep | null`) and `pr` (`{ number, state, url } | null`). History `actor` is `"owner"` or the Agent's name. Agent moves are logged to Activity as that Agent, not as `me`.
  - **REST (owner):** `GET /api/queue` → `{ running, queued (blocked last, each with waitingOn[]), review (each with next: fix-conflict · address-review · owner-review · close · no-pr) }`. `POST /api/tickets/:ref/pick` → `{ ticket, command: "/pick-task REF" }`: the Ticket goes `in-progress` (`409` if it is not queued or is blocked), and Activity records `สั่ง /pick-task REF`. The owner's `PATCH /api/tickets/:ref` still allows any → any.
  - **Seams for 07:** `inbox.onResolved(listener)` runs after any todo closes. `inbox.requestConfirmation(agentId, { project, ticket, title, detail, source })` files one open `approve` todo per source + Ticket. The `in-review` → approve todo → `done` + `MERGED` flow can reuse both. quotaStop and "ใส่กลับเข้าคิว" are not built (ticket 07). The page's step bar already reads `ticket.step`.
  - Not done: Agents cannot change a ระบบ's phase (no MCP tool for it), so only closing goes through `phase-or-close`. "รัน /run-task-queue" only shows the command to copy; it does not run it (out of scope per the spec). The step bar uses `wa-progress-bar` plus a label instead of a segmented bar.
- 2026-12-16 — Code review fixes. An Agent can no longer move a Ticket to `done`: `AGENT_MOVES["in-review"]` is empty, so `set_card_status(done)` is `conflict` for every scope. A Ticket closes only when the owner approves the "รีวิวและ merge PR" todo (PR → MERGED). The `write-confirm` close confirmation (`source = set_card_status:done`, `inbox.requestConfirmation`) is gone with it; `authorize("phase-or-close")` stays for later tools. Skills doc (`skills/_shared/trackers.md` on `feat/devboard-tracker`) already said `done` is the owner's; it now says Agent gets `conflict`. The step bar is a seven-segment bar (done / current / pending; a quota stop marks the current step), replacing the single `wa-progress-bar`. Tests: `test/tracker.test.ts`.
