# 08: อัปเดตสด (SSE)

**What to build:** เมื่อ Agent เรียก tool ใด ๆ (heartbeat, log_progress, เปลี่ยนสถานะ Ticket, ฝาก todo, ส่งแผน) หน้าเว็บที่เปิดอยู่อัปเดตทันทีโดยไม่ต้อง refresh และขึ้น toast สำหรับเหตุการณ์สำคัญ (todo ใหม่ แผนใหม่ PR เปิด)

**Blocked by:** 03 — Agent + MCP endpoint + Activity

**Status:** ready-for-agent

- [ ] server ส่งเหตุการณ์ผ่าน SSE ทุกครั้งที่ข้อมูลเปลี่ยน
- [ ] หน้าเว็บ re-render ส่วนที่เกี่ยวข้องโดยไม่ทำให้ช่องที่กำลังพิมพ์ หน้าต่างที่เปิด หรือการลากหาย
- [ ] toast สำหรับ todo ใหม่ แผนใหม่ และ PR เปิด
- [ ] เชื่อมต่อใหม่อัตโนมัติเมื่อ server restart
- [ ] test ครอบ: เรียก MCP แล้ว client SSE ได้รับเหตุการณ์ที่ถูกต้อง
