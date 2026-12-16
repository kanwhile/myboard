# 03: Agent + MCP endpoint + Activity

**What to build:** ฉันเชื่อมต่อ Agent (OpenBot, Claude Code, OpenCode, Codex) เข้าบอร์ดได้จากหน้า Agents: เลือกประเภท → ได้ token (แสดงครั้งเดียว) + config สำเร็จรูป → Agent เรียก `heartbeat` แล้วขึ้นว่าเชื่อมต่อสำเร็จ Agent ใช้ MCP (Streamable HTTP) อ่านระบบและส่งความคืบหน้าเข้าฟีด Activity ได้ ฉันเห็นทุก Agent พร้อมบทบาท สถานะ heartbeat และ rotate / revoke token ได้

**Blocked by:** 01 — Walking skeleton

**Status:** ready-for-agent

- [ ] MCP endpoint แบบ Streamable HTTP บน server เดียวกัน รองรับ `initialize`, `tools/list`, `tools/call`
- [ ] token ต่อ Agent: สร้าง (แสดงค่าครั้งเดียว, เก็บเป็น hash), rotate, revoke และระดับสิทธิ์ อ่านอย่างเดียว / อ่าน+เขียน / เขียนได้แต่เปลี่ยนเฟสหรือปิดงานต้องให้เจ้าของยืนยัน
- [ ] เรียก MCP โดยไม่มี token, token ที่ revoke แล้ว หรือเขียนด้วย token อ่านอย่างเดียว → ถูกปฏิเสธ
- [ ] tools: `heartbeat`, `list_projects`, `get_project(code)`, `log_progress(project, text)`, `set_health(project, health, reason)`
- [ ] Agent มีชื่อ ประเภท บทบาท (วางแผน / ลงมือทำ) สถานะ (กำลังทำงาน · รอคุณ · ว่าง · ออฟไลน์) ระบบ/งานปัจจุบัน heartbeat และจำนวนอัปเดต
- [ ] หน้า Agents แสดงการ์ด Agent ทุกตัว + ปุ่ม rotate / revoke + รายการ MCP tools
- [ ] ขั้นตอนเชื่อมต่อ 3 ขั้น พร้อม config สำหรับ OpenBot (Marketplace → Apps → Add MCP server), Claude Code, OpenCode, Codex, Cursor, REST และข้อความ instructions ตามบทบาท (รวมกฎห้ามขอความลับในแชต)
- [ ] ฟีดความเคลื่อนไหวรวม กรองตาม Agent / ฉัน / Git และ Activity ในหน้าระบบ
- [ ] test ครอบ: auth ทุกกรณี, heartbeat เปลี่ยนสถานะ Agent, `log_progress` ขึ้นใน Activity ของระบบ
