# 13: `devboard connect` — ต่อ Agent บนเครื่องใหม่ในคำสั่งเดียว

**What to build:** หลังติดตั้งบอร์ดบนเครื่องใหม่ ฉันรัน `devboard connect claude-code` (หรือ `opencode`, `codex`, `cursor`) แล้ว Agent ตัวนั้นเชื่อมกับบอร์ดทันที — CLI สร้าง token ให้และตั้งค่า MCP ของ Agent เอง สำหรับ `devboard connect openbot` ได้ค่าที่ต้องวางใน OpenBot (Marketplace → Apps → Add MCP server) และตรวจว่าปลุก OpenBot ผ่าน `openbot-cli` ได้ไหม

**Blocked by:** 03 — Agent + MCP endpoint + Activity, 12 — Installer คำสั่งเดียว + CLI `devboard`

**Status:** done

- [x] `connect <agent>` สร้าง token ผ่าน API ของ server ที่รันอยู่ (ตั้งชื่อ Agent = ประเภท + ชื่อเครื่อง, สิทธิ์ตั้งได้ด้วย option)
- [x] Claude Code: ตั้งค่าผ่าน CLI ของ Claude Code (เพิ่ม MCP server แบบ HTTP พร้อม header token)
- [x] OpenCode / Codex / Cursor: แก้ไฟล์ config แบบ merge ไม่ทับค่าอื่น และสำรองไฟล์เดิมก่อนแก้
- [x] ถ้ามีการตั้ง `devboard` ไว้แล้ว ถามก่อนแทนที่ และ revoke token เก่าเมื่อแทนที่
- [x] OpenBot: พิมพ์ชื่อ / URL / header ที่ต้องวาง + ข้อความ instructions สำหรับบทบาทผู้วางแผน; ตรวจว่ามี `openbot-cli` และบันทึกช่องทางปลุก (dispatch) ให้ Agent ถ้ามี
- [x] Agent ที่ไม่ได้ติดตั้งในเครื่อง → แจ้งชัดเจนและไม่สร้าง token ทิ้งไว้
- [x] `connect` รันซ้ำได้ (idempotent) และ `connect --list` แสดง Agent ที่ตั้งค่าไว้บนเครื่องนี้
- [x] `token create / rotate / revoke` ใช้ได้จาก CLI
- [x] หลัง connect เสร็จ บอร์ดเห็น Agent ใหม่ในหน้า Agents เมื่อ Agent เรียก `heartbeat` ครั้งแรก
- [x] smoke test ด้วย HOME ชั่วคราว: config ของแต่ละ Agent ถูกเขียน / merge / สำรองถูกต้อง และ token ใช้เรียก MCP ได้ (ใช้ CLI ของ Agent ปลอมแทนของจริง)

## Comments

- 2026-12-16 — Implemented: `devboard connect <claude-code|opencode|codex|cursor|openbot> [--scope] [--role] [--name] [--yes] [--openbot-agent]`, `connect --list`, `token create|rotate|revoke [--json]` (`src/cli/connect.ts`, per-Agent writers in `src/cli/agent-config.ts`). Claude Code: `claude mcp add --transport http --scope user devboard <url> --header "Authorization: Bearer …"`. OpenCode `~/.config/opencode/opencode.json` (`mcp.devboard`, type remote), Cursor `~/.cursor/mcp.json` (`mcpServers.devboard`), Codex `$CODEX_HOME/config.toml` (`[mcp_servers.devboard]` with `http_headers`); JSON/TOML merged in place, old file copied to `<file>.devboard-backup-<time>` and written atomically. Agent not installed, or a config that cannot be parsed → clear error before any token is created; if writing fails the new token is revoked. Existing `devboard` entry → asks (`--yes` skips); old token revoked via the local record (`connections.json` in the data folder) or by resolving the token found in the config (new `GET /api/agents/me`). OpenBot: prints Name / URL / Header + planner instructions; if `openbot-cli --help` works, dispatch `[openbot-cli, run, <agent>]` is stored on the Agent (new `dispatch` column, migration 6; `host` now set at connect). Agent name = `<kind>@<LocalHostName>`. `token rotate` on a connected Agent also rewrites its config. Tests: `test/connect.test.ts` (4, HTTP) + `smoke/connect.test.ts` (13, real binary, temp HOME, fake `claude`/`opencode`/`codex`/`openbot-cli`). Follow-ups: the Agents page still has its own copy of the instructions text and still shows Codex `bearer_token` — switch it to `src/core/agent-instructions.ts` and `http_headers` (ticket 15 is touching the page); OpenCode `opencode.jsonc` is not handled (only `opencode.json`); the OpenBot target agent for dispatch defaults to `devboard` (`--openbot-agent` to change); waking via dispatch itself is ticket 06/07's job.
