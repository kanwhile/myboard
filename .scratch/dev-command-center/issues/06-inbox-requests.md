# 06: รอคุณ (Inbox)

**What to build:** Agent ฝากเรื่องที่ทำเองไม่ได้ผ่าน `request_from_me` แล้วเรื่องนั้นกลายเป็น **todo** ในหน้า "รอคุณ": ใส่ key (บอกชื่อตัวแปร + ไฟล์ พร้อมปุ่มคัดลอกบรรทัด/เปิดไฟล์), ล็อกอิน/OTP (ลิงก์ปลายทาง), ตัดสินใจ (ตัวเลือก ก/ข/ค), อนุมัติ, ทำแทน (checklist) ฉันไปทำที่ปลายทางเองแล้วกลับมาติ๊ก — **บอร์ดไม่รับค่าความลับเลย** เมื่อปิด todo ที่ Agent หยุดรอ Agent กลับเป็นสถานะกำลังทำงาน

**Blocked by:** 03 — Agent + MCP endpoint + Activity

**Status:** done

- [x] `request_from_me(type, project, ticket?, title, detail, where, options?, checklist?, blocking)` รองรับ secret · login · decision · approve · manual
- [x] `get_request(id)` คืนสถานะและคำตอบ
- [x] ไม่มี REST หรือ MCP ใดรับค่าความลับ; todo secret เก็บเฉพาะชื่อตัวแปรและ path
- [x] หน้า "รอคุณ" แบ่ง Agent หยุดรออยู่ / ทำเมื่อสะดวก / ทำแล้ว (พร้อมคำตอบ) และเพิ่ม todo ของตัวเองได้
- [x] ติ๊ก / เลือกตัวเลือก / ติ๊ก checklist ครบ → todo ปิดพร้อมคำตอบ และบันทึก Activity
- [x] ปิด todo blocking ทั้งหมดของ Agent → Agent กลับเป็นกำลังทำงาน
- [x] todo ของระบบขึ้นในแถบขวาของหน้าระบบ, ชิป "รอคุณ n" บนการ์ด, ตัวเลขสรุป "รอคุณ" บน Command Center
- [x] ระบบที่มี todo blocking ขึ้นใน Attention
- [x] test ครอบ: ทุกประเภท, ไม่มี endpoint รับค่าความลับ, ปิด todo → Agent กลับมาทำงาน

## Comments

- 2026-12-16 — Implemented. MCP `request_from_me(type, project, ticket?, title, detail, where, options?, checklist?, blocking)` for `secret · login · decision · approve · manual`, and `get_request(id)` (status `open` / `done` + `answer`). Rules per type: `secret` needs `where.file` + `where.variable` (or `where.line` as `NAME=` with nothing after `=`); `login` needs `where.url`; `decision` needs 2+ `options` (string or `{ label, recommended }`, one recommended at most); `checklist` only on `manual`. **No secret anywhere:** the tool schemas have `additionalProperties: false` and no value field, Board Core rejects every unknown field on create / tick / checklist / own todo, and a `secret` tick takes no body. REST: `GET /api/requests?status=&project=`, `GET /api/requests/:id`, `POST /api/requests` (own todo, default `manual`), `POST /api/requests/:id/resolve` (`{}` · decision `{ option }` or `{ answer }` · approve optional `{ changes }`), `POST /api/requests/:id/checklist/:i` `{ done }` (the last tick closes it), `GET /api/requests/summary`, `GET /api/attention`. A blocking request sets the Agent to `waiting` ("รอคุณ: …"). When its last blocking todo closes, the Agent goes back to `working` ("ทำต่อหลัง: …"). Filing a todo logs `🙋 ฝาก todo` as Agent Activity, and closing one logs `✓ title → answer` as owner Activity. SSE (08): `todo.created` (with a toast for Agent todos), `todo.updated`, `todo.resolved`; `setWorkState` pushes `agent.changed`. Page: `#/inbox` (Agent หยุดรออยู่ / ทำเมื่อสะดวก / ทำแล้ว with answers, + เพิ่ม todo เอง, copy line / path, open file in VS Code for absolute paths, option buttons + free-text answer, ขอแก้, checklist), `#/attention`, a รอคุณ + ต้องโฟกัส number strip on Command Center, a "🙋 รอคุณ n" chip on cards, tab badges, and a รอคุณ box at the top of the ระบบ page side bar. Code: `src/core/inbox.ts`, `src/core/request-domain.ts`, `src/core/attention.ts`, `src/http/inbox-rest.ts`, `src/http/mcp-inbox.ts`, `public/inbox.ts`; migration appended to `src/db.ts`. Tests: `test/inbox.test.ts`, `test/attention.test.ts` (`bun test`). I checked the page in a browser against a seeded server: answering, the checklist, the live toast and the ระบบ side bar all worked.
  - Follow-ups: **09** wakes the Agent on close. `resolve` returns `{ request, agent }`, and `todo.resolved` / `agent.changed` are already pushed; add the `openbot-cli run` dispatch there. **07** needs the `source` column, which already exists and is returned in the API, but nothing sets it yet. Make `## รอเจ้าของตัดสิน` create a `decision` todo with `source` set, and make the answer write back to the Ticket. **10** owns the full Attention page (Check-in / ปลดล็อก buttons) and the full number strip. Both are minimal here. Attention lives in `src/core/attention.ts`, and 07 should add quotaStop there. `ticket` is checked only for the ref format and that it belongs to the ระบบ, not that the Ticket exists (02's Tickets merged after this was written). "เปิดไฟล์" works only for absolute paths, because the page cannot expand `~`. The page UI is plain HTML and CSS; ticket 15 moves it to Web Awesome (ADR-0004).

