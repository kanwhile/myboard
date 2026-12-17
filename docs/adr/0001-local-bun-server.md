# ADR-0001: Board server รันในเครื่องด้วย Bun + SQLite

- สถานะ: ตัดสินแล้ว — ADR-0007 เลิกข้อสมมติ "Agent ทุกตัวรันบนเครื่องเดียวกัน"
- วันที่: 2026-12-16

## บริบท

บอร์ดต้องเป็นทั้งหน้าเว็บติดตามงาน, MCP server ให้ Agent (OpenBot, Claude Code, OpenCode) และ tracker ของ `/run-task-queue` + `/pick-task` เจ้าของใช้คนเดียว และ Agent ทุกตัวรันบนเครื่องเดียวกัน

ตัวเลือกที่พิจารณา:

1. **Bun + TypeScript รันในเครื่อง** — `bun:sqlite` และ HTTP server ในตัว ไม่ต้องลง dependency เพิ่ม
2. **Node.js + TypeScript** — ภาษาเดียวกันแต่ต้องลง driver SQLite และ server เพิ่ม
3. **Go** — ได้ binary ตัวเดียว แต่ server กับหน้าเว็บคนละภาษา และ MCP SDK ทางการเป็น TypeScript
4. **Cloudflare Workers + D1 / Durable Object** — เข้าได้จากทุกที่ แต่ต้องทำ login (Cloudflare Access + OAuth/ token ของ MCP), ข้อมูลออกนอกเครื่อง, อัปเดตสดต้องผ่าน Durable Object และ Worker สั่ง `openbot-cli` ในเครื่องไม่ได้ ต้องมีโปรแกรมเชื่อมในเครื่องเพิ่ม

## การตัดสินใจ

ใช้ **TypeScript บน Bun** เป็น process เดียวในเครื่อง bind เฉพาะ `127.0.0.1:4545` เก็บข้อมูลใน SQLite ไฟล์เดียว ให้บริการ MCP (Streamable HTTP), REST + SSE และหน้าเว็บ static จากโมดูลแกนเดียวกัน

เหตุผลหลัก: เจ้าของยืนยันว่า **ไม่ต้องเปิดบอร์ดจากนอกเครื่อง และไม่มี Agent ที่รันที่อื่น** จึงไม่คุ้มกับงาน login, ความซับซ้อนของ Durable Object และโปรแกรมเชื่อมสำหรับปลุก OpenBot ที่ Cloudflare ต้องใช้

## ผลที่ตามมา

- ไม่ต้องมีระบบ login ของคน — ใช้ bearer token ต่อ Agent อย่างเดียว
- ปลุก OpenBot ผ่าน `openbot-cli` ได้ตรงจาก server
- บอร์ดใช้ได้เฉพาะตอนเครื่องเปิดและ server รันอยู่; เปิดจากมือถือ / นอกเครื่องไม่ได้
- test ใช้ Bun test runner เปิด server กับ SQLite ชั่วคราวผ่าน HTTP (seam เดียวตาม spec)
- ถ้าวันหน้าต้องเข้าจากนอกเครื่องหรือมี Agent ที่อื่น ให้เปิด ADR ใหม่ทบทวนตัวเลือกที่ 4 — โมดูลแกนที่แยกจากตัวแปลง MCP/REST ช่วยให้ย้ายได้โดยไม่เขียนกฎโดเมนใหม่
