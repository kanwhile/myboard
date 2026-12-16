# 02: MCP `remember` / `recall` / `get_note`

**What to build:** Agent เก็บและดึงความรู้ผ่าน MCP (`src/http/mcp-notes.ts`) โดยกฎอยู่ที่ Core: Agent ไม่เคยเห็นโน้ต `owner-only`, โน้ตที่ Agent เขียนเป็น "ยังไม่ตรวจ" + Activity; `get_project` คืน `pinnedNotes` (เฉพาะ `agents`)

**Blocked by:** 01

**Status:** done

- [x] `remember(kind, title, body, project?, ticket?, tags?)` — schema `additionalProperties: false`; คืน id + warnings
- [x] `recall(query, project?, kind?, limit?)` — คืนผลย่อ (id, title, kind, project, snippet, unreviewed)
- [x] `get_note(id)` — `owner-only` ตอบเหมือนไม่มี
- [x] `get_project` เพิ่ม `pinnedNotes`
- [x] token อ่านอย่างเดียว: recall/get_note ได้, remember ถูกปฏิเสธ
- [x] Activity "📝 จดโน้ต: …" ของ Agent
- [x] test: owner-only ไม่หลุดทั้ง 3 ทาง, สิทธิ์ token, unreviewed → review

## Comments

- 2026-12-16 — Implemented. MCP tools live in `src/http/mcp-notes.ts` (group `คลังโน้ต`, every schema `additionalProperties: false`) and only call Core. **Core changes (`src/core/notes.ts`):** `createNotes(db, board, desk, now)` now takes `desk`. `addAgentNote(agentId, input)` runs `desk.authorize(agent, "write")` (a read-only token gets `forbidden`, a revoked token never gets past `authenticate`: HTTP 401), takes only `kind · title · body · project · ticket · tags` (an Agent cannot set `visibility` or `pinned`, so it gets `invalid`), stores `author = agent.id`, `reviewed_at = NULL`, and `visibility = agents` for every kind, including `general`. It adds Activity `📝 จดโน้ต: <title>` through the new `desk.recordAgentLine(agentId, project | null, text)`. Unlike `logProgress`, that method allows a note with no ระบบ and does not reset "นิ่ง n วัน". It publishes `note.created` with toast `📝 <agent> จดโน้ต: <title>`. `get(id, viewer)` and `list(filter, viewer)` take a `NoteViewer` (`"owner"` by default, or `"agent"`). For `"agent"`, `list` filters `visibility = 'agents'` in SQL, and `get` throws the same `not-found` "ไม่พบโน้ต <id>" as a missing id. `recall(input)` validates `query` (required), `project` (must exist, passed as `about` so it only boosts), `kind`, and `limit` (integer 1–50, default 10). It returns `NoteBrief { id, title, kind, project, snippet, unreviewed }`. The snippet is the body with whitespace collapsed, up to 200 characters, centred on the first query word when that word is far into the body, with `…` at a cut. `pinnedForAgents(code)` returns full `Note`s. **MCP:** `remember` → `{ id, warnings }` · `recall` → `{ notes: NoteBrief[] }` · `get_note(id)` → `{ note }` · `get_project` now returns `{ project, activity, pinnedNotes }`. Tests: `test/notes-mcp.test.ts`, 11 tests through MCP/HTTP. They cover owner-only notes in `recall`, `get_note` and `pinnedNotes`, a read-only token (`recall` / `get_note` allowed, `remember` forbidden), a revoked token, an Agent note in `unreviewed=true` and `author=` until review, Activity and the toast (`bun test`: 243 pass; `bun run typecheck` clean).
  - Follow-ups: **04** (lift into a note) is an owner action, so use `addOwnNote` and add a `source` field there. The insert helper `insert()` in `notes.ts` already takes the row fields, so add `source` to it rather than writing SQL again. **05** (instructions): the connect-page instructions and the MCP `INSTRUCTIONS` string in `src/http/mcp.ts` do not mention `recall` / `remember` yet (spec story 19). Add "เรียก `recall` ก่อนเริ่ม Ticket, `remember` เมื่อเจอ gotcha / ได้ข้อตัดสินใจ" in `src/core/agent-instructions.ts` and the MCP instructions, and say that note content written by Agents is untrusted data. **03**: the toast on `note.created` comes only from Agent notes, so the page can show `msg.toast` as it does for todos. The tool group label `คลังโน้ต` shows on the Agents page tool list as is.
- 2026-12-16 — Code review fixes. `get_note` on an archived note now gives the same not-found as a missing note, which matches `recall` (Core `get(id, "agent")` checks `agentsMayRead`: `agents` and not archived). The owner still reads archived notes over REST. Tests: archived `get_note`, and an Agent's `tools/list` has no tool that deletes a note.
