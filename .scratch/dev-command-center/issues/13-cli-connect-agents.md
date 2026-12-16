# 13: `devboard connect` — ต่อ Agent บนเครื่องใหม่ในคำสั่งเดียว

**What to build:** หลังติดตั้งบอร์ดบนเครื่องใหม่ ฉันรัน `devboard connect claude-code` (หรือ `opencode`, `codex`, `cursor`) แล้ว Agent ตัวนั้นเชื่อมกับบอร์ดทันที — CLI สร้าง token ให้และตั้งค่า MCP ของ Agent เอง สำหรับ `devboard connect openbot` ได้ค่าที่ต้องวางใน OpenBot (Marketplace → Apps → Add MCP server) และตรวจว่าปลุก OpenBot ผ่าน `openbot-cli` ได้ไหม

**Blocked by:** 03 — Agent + MCP endpoint + Activity, 12 — Installer คำสั่งเดียว + CLI `devboard`

**Status:** ready-for-agent

- [ ] `connect <agent>` สร้าง token ผ่าน API ของ server ที่รันอยู่ (ตั้งชื่อ Agent = ประเภท + ชื่อเครื่อง, สิทธิ์ตั้งได้ด้วย option)
- [ ] Claude Code: ตั้งค่าผ่าน CLI ของ Claude Code (เพิ่ม MCP server แบบ HTTP พร้อม header token)
- [ ] OpenCode / Codex / Cursor: แก้ไฟล์ config แบบ merge ไม่ทับค่าอื่น และสำรองไฟล์เดิมก่อนแก้
- [ ] ถ้ามีการตั้ง `devboard` ไว้แล้ว ถามก่อนแทนที่ และ revoke token เก่าเมื่อแทนที่
- [ ] OpenBot: พิมพ์ชื่อ / URL / header ที่ต้องวาง + ข้อความ instructions สำหรับบทบาทผู้วางแผน; ตรวจว่ามี `openbot-cli` และบันทึกช่องทางปลุก (dispatch) ให้ Agent ถ้ามี
- [ ] Agent ที่ไม่ได้ติดตั้งในเครื่อง → แจ้งชัดเจนและไม่สร้าง token ทิ้งไว้
- [ ] `connect` รันซ้ำได้ (idempotent) และ `connect --list` แสดง Agent ที่ตั้งค่าไว้บนเครื่องนี้
- [ ] `token create / rotate / revoke` ใช้ได้จาก CLI
- [ ] หลัง connect เสร็จ บอร์ดเห็น Agent ใหม่ในหน้า Agents เมื่อ Agent เรียก `heartbeat` ครั้งแรก
- [ ] smoke test ด้วย HOME ชั่วคราว: config ของแต่ละ Agent ถูกเขียน / merge / สำรองถูกต้อง และ token ใช้เรียก MCP ได้ (ใช้ CLI ของ Agent ปลอมแทนของจริง)
