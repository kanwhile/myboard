# 13: สถานะ CI ของ PR

**What to build:** บอร์ดรู้สถานะ CI ของ PR ที่ผูกกับ Ticket (ผ่าน / ไม่ผ่าน / กำลังรัน / ไม่มี) และหน้าเว็บแสดงเป็น pill ใน Ticket drawer, การ์ด Kanban และแถว "PR ค้าง" ในหน้าคิว

ดู spec หัวข้อ "ส่วนขยาย 2026-12-18" · Comments ของ ticket 02, 03, 08 · `src/core/pr-sync.ts`

**Blocked by:** —

**Status:** ready-for-agent

- [ ] Board Core: เก็บสถานะ CI คู่กับข้อมูล PR ของ Ticket อัปเดตตอน sync PR (ใช้ `gh` แบบเดียวกับที่ pr-sync ใช้อยู่) และตอนที่ Agent รายงานขั้น `ci` ถ้าเหมาะ
- [ ] REST และ MCP (`get_card`) ส่งสถานะ CI ออกไป
- [ ] หน้าเว็บ: pill CI ใน drawer, Kanban และแถว PR ค้าง สีตามความหมายใน `DESIGN.md` (`public/meaning.ts`)
- [ ] test ผ่าน HTTP โดยไม่เรียก GitHub จริง (ใช้ seam ที่ pr-sync มีอยู่สำหรับ test)
- [ ] `bun test`, `bun run typecheck`, `bun run build` ผ่าน
