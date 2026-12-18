# 13: สถานะ CI ของ PR

**What to build:** บอร์ดรู้สถานะ CI ของ PR ที่ผูกกับ Ticket (ผ่าน / ไม่ผ่าน / กำลังรัน / ไม่มี) และหน้าเว็บแสดงเป็น pill ใน Ticket drawer, การ์ด Kanban และแถว "PR ค้าง" ในหน้าคิว

ดู spec หัวข้อ "ส่วนขยาย 2026-12-18" · Comments ของ ticket 02, 03, 08 · `src/core/pr-sync.ts`

**Blocked by:** —

**Status:** done

- [x] Board Core: เก็บสถานะ CI คู่กับข้อมูล PR ของ Ticket อัปเดตตอน sync PR (ใช้ `gh` แบบเดียวกับที่ pr-sync ใช้อยู่) และตอนที่ Agent รายงานขั้น `ci` ถ้าเหมาะ
- [x] REST และ MCP (`get_card`) ส่งสถานะ CI ออกไป
- [x] หน้าเว็บ: pill CI ใน drawer, Kanban และแถว PR ค้าง สีตามความหมายใน `DESIGN.md` (`public/meaning.ts`)
- [x] test ผ่าน HTTP โดยไม่เรียก GitHub จริง (ใช้ seam ที่ pr-sync มีอยู่สำหรับ test)
- [x] `bun test`, `bun run typecheck`, `bun run build` ผ่าน

## Comments

- `ticket.ci`: `pass` / `fail` / `pending` / `none` (PR ไม่มี check) / `null` (ยังไม่ได้อ่าน หรือเพิ่งเปลี่ยน PR) — อยู่บน Ticket ไม่ได้อยู่ใน `TicketPr` เพื่อไม่ให้สัญญาตัวรัน (`RunnerJob.pr`) และ `set_card_pr` เปลี่ยน · เก็บใน column `tickets.pr_ci` (migration ใหม่ท้าย `src/db.ts`)
- pr-sync อ่าน `gh pr view <url> --json statusCheckRollup` ของ Ticket in-progress / unclear / in-review ที่มี PR GitHub ยังไม่ merge ทุกรอบ poll และอ่านทันทีเมื่อ Agent รายงานขั้น `ci` (subscribe `board.changes`) · อ่านไม่ได้ = เก็บค่าเดิม · เขียน CI ไม่แตะ `updated_at` ของ Ticket และกิจกรรมล่าสุดของระบบ (`board.recordTicketCi`)
- `get_card` ส่ง `card.ci` · `get_card_pr` เพิ่ม `ci` (test เดิม 3 ตัวที่เทียบผลตรงตัวเพิ่ม `ci: null`)
- หน้าเว็บ: `ciPill(ci)` ใน `public/queue.ts` (สีจาก `CI_MEANING` / ป้ายจาก `CI_LABEL` ใน `public/meaning.ts`) ใช้ใน drawer (แถว PR + กล่อง Pull request), การ์ด Kanban (ไม่แสดงบนการ์ดเสร็จ), แถว PR ค้าง และการ์ดกำลังรันในหน้าคิว
- ตรวจด้วยมือ (seed ใน HOME ชั่วคราว ตั้ง `pr_ci` ใน DB เอง, ธีมสว่าง 1194px): คิว (กำลังรัน "CI กำลังรัน", PR ค้าง "CI ไม่ผ่าน"), Kanban INV-POS, drawer INV-POS-2 — ยังไม่ได้ดูธีมมืด และไม่ได้ลองกับ GitHub จริง

- 2026-12-18: Merged into redesign/daily-brief (851bc0f). Closed by the coordinator. Not checked by hand: the dark theme, and a run against real GitHub.
