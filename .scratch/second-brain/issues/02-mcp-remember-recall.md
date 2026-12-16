# 02: MCP `remember` / `recall` / `get_note`

**What to build:** Agent เก็บและดึงความรู้ผ่าน MCP (`src/http/mcp-notes.ts`) โดยกฎอยู่ที่ Core: Agent ไม่เคยเห็นโน้ต `owner-only`, โน้ตที่ Agent เขียนเป็น "ยังไม่ตรวจ" + Activity; `get_project` คืน `pinnedNotes` (เฉพาะ `agents`)

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] `remember(kind, title, body, project?, ticket?, tags?)` — schema `additionalProperties: false`; คืน id + warnings
- [ ] `recall(query, project?, kind?, limit?)` — คืนผลย่อ (id, title, kind, project, snippet, unreviewed)
- [ ] `get_note(id)` — `owner-only` ตอบเหมือนไม่มี
- [ ] `get_project` เพิ่ม `pinnedNotes`
- [ ] token อ่านอย่างเดียว: recall/get_note ได้, remember ถูกปฏิเสธ
- [ ] Activity "📝 จดโน้ต: …" ของ Agent
- [ ] test: owner-only ไม่หลุดทั้ง 3 ทาง, สิทธิ์ token, unreviewed → review

## Comments
