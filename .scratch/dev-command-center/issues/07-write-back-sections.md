# 07: การเขียนกลับของ `pick-task` → รอคุณ / Attention

**What to build:** เมื่อ `pick-task` เขียนกลับ Ticket ใต้หัวข้อของมัน บอร์ดเปลี่ยนสิ่งนั้นเป็นงานของฉันอัตโนมัติ: `## คำถาม` / `## รอเจ้าของตัดสิน` กลายเป็น todo ตัดสินใจ (ตัวเลือก ก/ข/ค + ตัวที่แนะนำ) ตอบแล้ว Ticket กลับเข้าคิวพร้อมคำตอบ; `## หยุดเพราะโควตา` ขึ้นใน Attention พร้อมปุ่มใส่กลับเข้าคิว; Ticket ที่เข้า `in-review` สร้าง todo "รีวิวและ merge PR" — อนุมัติแล้ว Ticket เสร็จ ขอแก้แล้ว PR เป็น CHANGES_REQUESTED

**Blocked by:** 04 — Tracker `devboard` + หน้าคิว, 06 — รอคุณ (Inbox)

**Status:** done

- [x] `append_card_section(ref, heading, body)` เก็บหัวข้อไว้ใน Ticket
- [x] `## คำถาม` หรือ `## รอเจ้าของตัดสิน` → Ticket เป็น `unclear` และเกิด todo decision (ตัวเลือกจาก body, ระบุที่มา)
- [x] ตอบ todo decision → Ticket กลับเป็น `queued` และคำตอบถูกเขียนกลับ Ticket
- [x] `## หยุดเพราะโควตา` → Ticket ติด quotaStop, ระบบขึ้น Attention, แท็บคิวแสดงแยก; "ใส่กลับเข้าคิว" → `queued`
- [x] Ticket เข้า `in-review` พร้อม PR → เกิด todo approve ที่ลิงก์ PR
- [x] อนุมัติ todo → Ticket `done` + PR MERGED; ขอแก้ → PR CHANGES_REQUESTED และ Ticket คง in-review
- [x] test ครอบทุกเส้นทางข้างบนผ่าน MCP + REST

## Comments

- 2026-12-16 — Implemented. Rules in `src/core/tracker.ts` (write-back, quota, PR review), option parsing in `src/core/write-back.ts`, quota reason in `src/core/attention.ts`; the inbox gained `fileForAgent` / `openForTicket` (`requestConfirmation` now wraps `fileForAgent`). One migration appended to `src/db.ts`: table `ticket_sections` and `tickets.quota_stop_at`. Tests: `test/write-back.test.ts` (21, over MCP + REST + SSE). Checked in a real browser against a seeded server: the decision todo with parsed options and the recommended one, answering it (Ticket back to queued, answer in the Ticket dialog), the "รีวิวและ merge PR" todo with the PR link (tick → done + MERGED), the ⛽ section of the คิว tab, and "ใส่ … กลับเข้าคิว" on the Attention card.
  - **For ticket 11 — MCP tool `append_card_section({ ref, heading, body })`** (group `tracker`, needs a write token) → `{ card }`, or `{ card, request }` when a todo was filed. `heading` may be sent with or without `## `; it is stored without it. `card.sections` is `[{ heading, body, by, at }]`, oldest first, and `get_card` returns it.
    - `## คำถาม` / `## รอเจ้าของตัดสิน` → a `decision` todo with `source` = `"## คำถาม"` / `"## รอเจ้าของตัดสิน"`. Options come from body lines that start with one Thai consonant or Latin letter plus `.` or `)` (`ก. …`, `- ข) …`). The recommended one says แนะนำ / recommended on its line (not ไม่แนะนำ), or a line `แนะนำ: ข` names it. Fewer than two options → the owner answers in free text. An `in-progress` Ticket goes `unclear` and the todo is blocking. An `in-review` Ticket stays in review and the todo does not block.
    - The owner's answer is written back under `## คำตอบเจ้าของ` (by `owner`), e.g. `ตอบ ## รอเจ้าของตัดสิน (todo #3): เลือก: ข. …`. When no question todo on the Ticket is still open and the Ticket is still `unclear`, it goes `queued`.
    - **AGENT_MOVES changed:** `unclear → in-review` is now allowed, because pick-task step 9 writes `## รอเจ้าของตัดสิน` and still opens its PR (step 12).
    - `## หยุดเพราะโควตา` on an `in-progress` or `in-review` Ticket sets `card.quotaStop = { at, note }` (note = the latest body under that heading). The status does not change, the Agent goes idle (`หยุดเพราะโควตา: REF`), and the board pushes `ticket.quota-stopped` with a toast. Any status change clears it. Owner REST `POST /api/tickets/:ref/requeue` → `{ ticket }`: `in-progress` → `queued`; `in-review` stays in review with the flag cleared; `409` if the Ticket is not stopped. `GET /api/queue` adds `quotaStopped[]`, and those Tickets leave `running` / `review`. `GET /api/attention` items add `quotaStopped: string[]` and the reason `หยุดเพราะโควตา n ใบ`.
    - Any other heading is just stored.
  - **PR review:** when a Ticket is `in-review` and its PR is `OPEN` (after either `set_card_status` or `set_card_pr`, in any order), the board files one `approve` todo, `source = "review-pr"`, `where.url` = the PR url, title `รีวิวและ merge PR #n · REF …`. Approve → PR `MERGED` + Ticket `done` (actor `owner`). Ask for changes → PR `CHANGES_REQUESTED`, the Ticket stays `in-review`, and the request is written back under `## ขอแก้จากเจ้าของ`. After fixing, pick-task should call `set_card_pr({ state: "OPEN" })` to ask for a new review; that files a new todo. The board only records `MERGED`; it does not merge on GitHub.
  - Carry-overs done: 06 — `source` is set on every board-filed todo, and `request_from_me` / own todos now refuse a `ticket` that does not exist (400 / `invalid`). Tests in 06 and 14 that named `PAY-GW-6` now create `PAY-GW-1`. 10 — the quotaStop reason and the requeue button in `attentionCard`. 08 — toasts on `todo.created` (question, review) and `ticket.quota-stopped`.
  - Follow-ups: a review todo stays open if the Agent closes the Ticket or reports `MERGED` itself; nothing closes it automatically. Todo detail on the รอคุณ page does not keep line breaks, so a multi-line `## รอเจ้าของตัดสิน` body shows on one line (the options still show as buttons, and the Ticket dialog keeps the breaks).
