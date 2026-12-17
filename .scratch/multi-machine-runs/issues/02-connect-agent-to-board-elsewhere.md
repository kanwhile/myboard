# 02: เชื่อม Agent บนเครื่องอื่นกับบอร์ดกลาง

**What to build:** บนเครื่องที่ไม่มีบอร์ดของตัวเอง ฉันรัน `devboard connect opencode --board <url>` (หรือ `claude-code`) แล้ว Agent บนเครื่องนั้นใช้ MCP ของบอร์ดกลางได้ และบอร์ดแสดงว่า Agent ตัวนั้นอยู่เครื่องไหน

**Blocked by:** 01 — เพิ่มเครื่องเข้าบอร์ด

**Status:** ready-for-agent

- [ ] `connect`, `token` รับ `--board <url>`; ไม่ส่งมาแต่มี config ของตัวรัน ใช้ URL จาก config นั้น; ไม่มีทั้งสองอย่างทำงานแบบเดิม (บอร์ดในเครื่อง)
- [ ] `src/cli/connect.ts` เลิกผูก URL กับ `HOSTNAME` + port ใน config ของบอร์ด; ข้อความเมื่อต่อบอร์ดกลางไม่ได้บอกให้ตรวจ tunnel
- [ ] config ของ Agent ที่เขียนลงเครื่องชี้ MCP ไปที่ URL ที่ให้มา
- [ ] `agents.host` เป็นชื่อเครื่องที่ Agent อยู่ และหน้า Agent แสดง
- [ ] test: รัน CLI เป็น process ชี้ไปที่บอร์ดชั่วคราวด้วย `--board` โดยไม่มี config ของบอร์ดในเครื่อง แล้ว token ที่ได้เรียก MCP ได้

## Comments
