# 03: Agent + MCP endpoint + Activity

**What to build:** ฉันเชื่อมต่อ Agent (OpenBot, Claude Code, OpenCode, Codex) เข้าบอร์ดได้จากหน้า Agents: เลือกประเภท → ได้ token (แสดงครั้งเดียว) + config สำเร็จรูป → Agent เรียก `heartbeat` แล้วขึ้นว่าเชื่อมต่อสำเร็จ Agent ใช้ MCP (Streamable HTTP) อ่านระบบและส่งความคืบหน้าเข้าฟีด Activity ได้ ฉันเห็นทุก Agent พร้อมบทบาท สถานะ heartbeat และ rotate / revoke token ได้

**Blocked by:** 01 — Walking skeleton

**Status:** done

- [x] MCP endpoint แบบ Streamable HTTP บน server เดียวกัน รองรับ `initialize`, `tools/list`, `tools/call`
- [x] token ต่อ Agent: สร้าง (แสดงค่าครั้งเดียว, เก็บเป็น hash), rotate, revoke และระดับสิทธิ์ อ่านอย่างเดียว / อ่าน+เขียน / เขียนได้แต่เปลี่ยนเฟสหรือปิดงานต้องให้เจ้าของยืนยัน
- [x] เรียก MCP โดยไม่มี token, token ที่ revoke แล้ว หรือเขียนด้วย token อ่านอย่างเดียว → ถูกปฏิเสธ
- [x] tools: `heartbeat`, `list_projects`, `get_project(code)`, `log_progress(project, text)`, `set_health(project, health, reason)`
- [x] Agent มีชื่อ ประเภท บทบาท (วางแผน / ลงมือทำ) สถานะ (กำลังทำงาน · รอคุณ · ว่าง · ออฟไลน์) ระบบ/งานปัจจุบัน heartbeat และจำนวนอัปเดต
- [x] หน้า Agents แสดงการ์ด Agent ทุกตัว + ปุ่ม rotate / revoke + รายการ MCP tools
- [x] ขั้นตอนเชื่อมต่อ 3 ขั้น พร้อม config สำหรับ OpenBot (Marketplace → Apps → Add MCP server), Claude Code, OpenCode, Codex, Cursor, REST และข้อความ instructions ตามบทบาท (รวมกฎห้ามขอความลับในแชต)
- [x] ฟีดความเคลื่อนไหวรวม กรองตาม Agent / ฉัน / Git และ Activity ในหน้าระบบ
- [x] test ครอบ: auth ทุกกรณี, heartbeat เปลี่ยนสถานะ Agent, `log_progress` ขึ้นใน Activity ของระบบ

## Comments

- 2026-12-16 — Implemented. MCP (Streamable HTTP, JSON responses) at `POST /mcp`: `initialize`, `ping`, `tools/list`, `tools/call`; tools `heartbeat`, `list_projects`, `get_project`, `log_progress`, `set_health`. Bearer token per Agent (`dvb_…`, shown once, stored as SHA-256), rotate `POST /api/agents/:id/rotate`, revoke `DELETE /api/agents/:id`; scopes `read` / `read-write` / `write-confirm`. Missing/unknown/revoked token → HTTP 401; write with a read token → tool error, nothing changes; non-loopback `Origin` → 403. Agents report status via `heartbeat` (working / waiting / idle) and show `offline` after 15 min without one. Activity: `GET /api/activity?actor=agent|me|git&project=CODE`, `POST /api/activity` (owner, or an Agent with its bearer token = the REST config). Page: `#/agents` (cards, rotate / revoke, tool list, 3-step connect with configs for OpenBot / Claude Code / OpenCode / Codex / Cursor / REST, role instructions, live heartbeat check) and `#/activity` (ทั้งหมด / Agent / ฉัน / Git + per-ระบบ filter). Code: `src/core/agents.ts`, `src/core/agent-domain.ts`, `src/http/mcp.ts`, `src/http/agents-rest.ts`, `public/agents.ts`; tests in `test/agents.test.ts` (`bun test`).
  - Not met here: "Activity ในหน้าระบบ". The ระบบ page comes from ticket 02. The data is ready (`GET /api/activity?project=CODE`; `get_project` returns recent activity; `#/activity` filters by ระบบ). Wire it into the ระบบ page's timeline tab after 02 merges.
  - Follow-ups: `authorize(agent, "phase-or-close")` already blocks `write-confirm` tokens, but no tool in this ticket changes phase or closes work. Ticket 04 (`set_card_status` → done) must call it and route the change to an owner confirmation. Owner edits over REST do not log Activity yet; ticket 02 should log Ticket changes through `desk.recordActivity` (the `activity` table). Nothing writes `actor=git` yet. Live push (SSE) is ticket 08; until then the Agents page polls every 15 s.
- 2026-12-16 — Activity on the ระบบ page is done in ticket 02: the ระบบ page has a ไทม์ไลน์ tab that reads `GET /api/activity?project=CODE` and adds notes through `POST /api/activity`. Owner edits to Tickets and ระบบ over REST now log as `actor=me` through `desk.recordActivity`.
- 2026-12-16 — Code review fixes. `/mcp` uses the shared loopback guard (`src/http/guard.ts`), which now also checks `Host`. Who wrote a `POST /api/activity` line (Agent with credentials vs owner) is decided in Board Core (`desk.postActivity`), and `get_project` calls `desk.projectWithActivity`; the REST and MCP adapters only parse. `mcpRoutes` takes one services object. The Agent kind picker in the connect dialog is a `wa-radio-group` of `wa-radio appearance="button"`. `desk` / Agent Desk is in `GLOSSARY.md`.
