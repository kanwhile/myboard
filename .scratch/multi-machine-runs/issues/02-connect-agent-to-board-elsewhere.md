# 02: เชื่อม Agent บนเครื่องอื่นกับบอร์ดกลาง

**What to build:** บนเครื่องที่ไม่มีบอร์ดของตัวเอง ฉันรัน `devboard connect opencode --board <url>` (หรือ `claude-code`) แล้ว Agent บนเครื่องนั้นใช้ MCP ของบอร์ดกลางได้ และบอร์ดแสดงว่า Agent ตัวนั้นอยู่เครื่องไหน

**Blocked by:** 01 — เพิ่มเครื่องเข้าบอร์ด

**Status:** done

- [x] `connect`, `token` รับ `--board <url>`; ไม่ส่งมาแต่มี config ของตัวรัน ใช้ URL จาก config นั้น; ไม่มีทั้งสองอย่างทำงานแบบเดิม (บอร์ดในเครื่อง)
- [x] `src/cli/connect.ts` เลิกผูก URL กับ `HOSTNAME` + port ใน config ของบอร์ด; ข้อความเมื่อต่อบอร์ดกลางไม่ได้บอกให้ตรวจ tunnel
- [x] config ของ Agent ที่เขียนลงเครื่องชี้ MCP ไปที่ URL ที่ให้มา
- [x] `agents.host` เป็นชื่อเครื่องที่ Agent อยู่ และหน้า Agent แสดง
- [x] test: รัน CLI เป็น process ชี้ไปที่บอร์ดชั่วคราวด้วย `--board` โดยไม่มี config ของบอร์ดในเครื่อง แล้ว token ที่ได้เรียก MCP ได้

## Comments

- 2026-12-17 — `src/cli/board-target.ts` (`resolveBoard`: `--board` → `runner.json` → the board installed here; only the last reads `config.json` and compares `dbPath`), `src/cli/connect.ts` (`--board` on `connect`, `connect --list`, `token create | rotate | revoke`), `src/cli/agent-config.ts` (`existing()` also returns the entry's URL). Tests: `test/connect-cli.test.ts` — the CLI as a process in a throwaway HOME against a test board, a stand-in `claude` for Claude Code, and a real `devboard serve` in that HOME for the unchanged local case.
  - A board elsewhere is asked `GET /api/health` before a token is made or a file written; no answer → exit 1 with a message to check the SSH tunnel.
  - `agents.host` is the name the board has for the machine (`GET /api/runner/me` with the runner's token, which does not count as connected) when the runner config points at the same board; otherwise the OS name as before. The Agents page shows it as "เครื่อง <ชื่อ>".
  - `connections.json` records which board each Agent was connected to; `connect --list` asks that board.
  - `connectedAgent(kind, board)` in `src/cli/connect.ts` answers "is this Agent on this machine connected to this board" for ticket 04.
  - Follow-ups: `--board` must be a loopback URL (the board's guard refuses others with 403; the CLI says so); an Agent can still overwrite its `host` through the MCP `heartbeat` tool; the "เครื่อง" label on the page is covered only by its presence in the bundle; `devboard machine` still builds its URL from `config.json` (it is a server-machine command).
