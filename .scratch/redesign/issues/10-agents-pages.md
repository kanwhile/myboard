# 10: Agents — Agents · ความเคลื่อนไหว · เครื่อง · เชื่อมต่อ Agent

**What to build:** เรื่องของ Agent และเครื่องอยู่ใต้เมนูเดียว: การ์ด Agent ที่บอกบทบาท งานปัจจุบันพร้อมขั้นตอน และปุ่มจัดการ, ความเคลื่อนไหวจัดกลุ่มตามวัน, เครื่องที่ลงทะเบียน (ADR-0007), และการเชื่อมต่อ Agent เป็น 3 ขั้นที่เห็นพร้อมกัน

ดู spec และ story กลุ่ม Agents · mockup: `c-daily-brief.html#agents`, `#agents/activity`, `#agents/connect`

**Blocked by:** 01

**Status:** done

- [x] หัวหน้าตาม pattern ใหม่ (จำนวนเชื่อมต่อ · ทำงาน)
- [x] Agents: การ์ดต่อ Agent — avatar, ชื่อ, บทบาท + ขอบเขตระบบ, สถานะ (ทำงาน / ว่าง / รอคุณ), งานปัจจุบัน + แถบขั้นตอน (กดเปิด Ticket drawer เมื่อมี drawer แล้ว), อัปเดตล่าสุด, ช่องทางปลุก, ปุ่ม Rotate / Revoke / ปิดการปลุก (ความสามารถเดิม); รายการ MCP tools
- [x] ความเคลื่อนไหว: จัดกลุ่มตามวัน, avatar ผู้ทำ, ข้อความรองเป็นชื่อระบบ, ตัวกรองระบบ / ผู้ทำ, อัปเดตสด
- [x] เครื่อง: เครื่องที่ลงทะเบียน สถานะการต่อ ระบบที่รันได้ และการจัดการที่มีอยู่แล้ว ด้วยภาษาภาพเดียวกับหน้าอื่น
- [x] เชื่อมต่อ Agent: 3 การ์ด (สร้าง Token · วางค่าในเครื่องที่ Agent รัน · ทดสอบ heartbeat), ขั้นที่ผ่านมีเครื่องหมายเสร็จ, คำเตือน token แสดงครั้งเดียว, กล่องโค้ดพื้นเข้ม
- [x] ไม่มีการเปลี่ยน REST / MCP; test เดิมผ่านทั้งหมด
- [x] ตรวจด้วยมือ 4 sub-tab ทั้งสองธีม รวม empty state

## Comments

- ตรวจด้วยมือ (seed ใน HOME ชั่วคราว, 1440px และ 1100px, ธีมสว่างและมืด): ทั้ง 4 sub-tab ตอนว่าง (ไม่มี Agent / ความเคลื่อนไหว / เครื่อง) และตอนมีข้อมูล (Agent 3 ตัว: ทำงาน, ทำงานพร้อม Ticket + แถบขั้นตอน, รอคุณ) · กดงานปัจจุบันบนการ์ด → `#/p/<code>/<ref>` เปิด drawer · "ดูความเคลื่อนไหว" กรองเป็น Agent ตัวนั้น · เชื่อมต่อครบ 3 ขั้นและ heartbeat แรกเข้าสดจน ✓ ขั้น 3 · 1100px กริดลดเป็น 2 คอลัมน์
- dialog "เชื่อมต่อ Agent" เดิมถูกแทนด้วย sub-tab `#/agents/connect` (Rotate token พาไปขั้น 2 ที่นี่, ออกจาก sub-tab แล้ว token หาย) — ใครจะเปิดการเชื่อมต่อจากที่อื่นให้ลิงก์ไป `#/agents/connect`
- การ์ดงานปัจจุบันยังลิงก์ไป `#/p/<code>/<ref>`; ต่อกับ drawer ใหม่ของ ticket 02 ทีหลังได้ที่ `renderNow` ใน `public/agents.ts`
- ไม่มี test ใหม่: seam ที่ตกลงไว้คือ bundle ของหน้า (`test/page.test.ts`) และงานนี้ไม่เพิ่ม component หรือ token ใหม่ที่ต้อง assert

- 2026-12-17: Merged into redesign/daily-brief (0063cff). Closed by the coordinator. The current task on an Agent card still opens `#/p/<code>/<ref>`. Pointing it at the new Ticket drawer from ticket 02 is a follow-up.
