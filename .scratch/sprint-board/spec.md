# Spec: Sprint Board (เหมือน Sprint Board ใน Notion ของ passadu-v2)

สถานะ: ตกลงกับเจ้าของแล้ว 2026-12-20 (grill รอบ 1–2, Q1–Q17)

## ปัญหา

บอร์ดติดตาม Ticket ด้วยสถานะ priority AC PR และ Blocked by ได้แล้ว แต่ยังขาดสิ่งที่ flow ใน Notion ใช้: รอบ Sprint, รอบปล่อยของขึ้น UAT / Prod, ชนิดงาน, ความรุนแรงของบั๊ก และผู้รับงานที่ระบุล่วงหน้าได้ รวมถึงมุมมองที่จัดตามสิ่งเหล่านี้

## สิ่งที่ห้ามเปลี่ยน

- สถานะ 7 ตัวและ state machine (`AGENT_MOVES`) คงเดิมทุกเส้น — Agent ตั้ง `done` และ `on-staging` เองไม่ได้ เข้า `on-staging` ได้ทางเดียวคือ merge (`closeMerged`, ADR-0008) — เจ้าของเลือกคงเดิมใน Q8
- priority, ac, blockedBy, pr, ci, branch, worktree, sections, attachments ทำงานเหมือนเดิม
- ห้ามเก็บ key / รหัสผ่านในช่องใหม่ (เป็นข้อความสั้นตามรูปแบบหรือ enum เท่านั้น)

## ช่องใหม่บน Ticket (ว่างได้ทุกช่อง ไม่ย้อนเติม)

| ช่อง | ค่า | หมายเหตุ |
|---|---|---|
| `sprint` | `{ id, name } \| null` | Sprint ที่ปิดแล้วตั้งให้ไม่ได้ |
| `uatRelease` | `uat-YYYY.MM.DD-N` หรือ null | ตรวจรูปแบบ + วันที่จริง + N ≥ 1; เป็นป้าย ไม่เปลี่ยนสถานะ |
| `prodRelease` | `vYYYY.MM.DD-N` หรือ null | เหมือนข้างบน; ไม่ต้องมีรอบ UAT ก่อน |
| `severity` | Critical · High · Medium · Low หรือ null | ไม่ผูกกับ Type |
| `type` | Bug · Feature · Task · Question · Docs หรือ null | |
| `by` (Assignee) | ข้อความอิสระ | คอลัมน์ `assignee` เดิม; ตั้งได้ก่อนหยิบ; ตอนหยิบใส่ชื่อ Agent เฉพาะเมื่อว่าง (เดิม); Agent อื่นหยิบได้ Assignee ไม่เปลี่ยน |

การเปลี่ยนช่องเหล่านี้ลง Activity หนึ่งบรรทัด (เช่น `DEVBOARD-5 → Sprint 5`) ไม่ลง history (history = การเปลี่ยนสถานะ)

## Sprint

- ใช้ร่วมทั้งบอร์ด: `id`, `name`, `start` (YYYY-MM-DD), `end`, `state` = `planned` → `active` → `closed`; `active` ได้ทีละหนึ่ง = Sprint ปัจจุบัน
- ชื่อเริ่มต้น `Sprint N (d–d MMM)` นับต่อจากเลขมากสุดเดิม; แก้ได้
- เจ้าของเท่านั้นที่สร้าง แก้ เริ่ม ปิด (REST ของเจ้าของ) — Agent อ่านได้ (`list_sprints`) และตั้ง Sprint ให้ Ticket ได้
- ปิด: Ticket ที่ done อยู่กับ Sprint เดิม; ที่ยังไม่ done ย้ายไป Sprint ที่เจ้าของเลือก (ที่ยังไม่ปิด) หรือถอดออก (`moveTo: id | null`)
- อ้างใน MCP ด้วย id, ชื่อตรงทั้งคำ หรือ `"current"`

## Backlog / Ready

ไม่เพิ่มสถานะ: Backlog = `draft`, Ready = `queued` (ชื่อคอลัมน์บนหน้า Sprint) ฟอร์มเพิ่ม Ticket เลือกได้ว่า Backlog หรือ Ready ค่าเริ่มต้น Ready (เดิม)

## MCP

- `set_card_fields` ใหม่ (write): `ref` + ช่องใดก็ได้ใน sprint, uatRelease, prodRelease, severity, type, assignee; `null` = ล้าง; ไม่แตะสถานะ
- `list_sprints` ใหม่ (read): Sprint ทั้งหมด + ตัวที่ active
- `list_cards`: ตัวกรองเพิ่ม `sprint`, `assignee`, `type` (`status` ยังบังคับ; queued ยังข้ามใบที่ถูกบล็อก)
- `create_plan` / `revise_plan`: Ticket รับ sprint, uatRelease, prodRelease, severity, type, assignee
- `get_card` / `list_cards`: Ticket มีช่องใหม่ (ช่องว่าง = null)

## หน้าเว็บ — หน้า "Sprint" ใน nav (รวมทุกระบบ กรองระบบ / Type / Assignee ได้)

- **Sprint Board**: คอลัมน์ Backlog · Ready · in-progress · unclear · in-review · on-staging · done; ในคอลัมน์เรียง priority → severity → ref; done แสดง 20 ใบล่าสุด + "ดูทั้งหมด"; ลากตามกฎ Kanban เดิมของเจ้าของ; มีตัวกรอง Sprint
- **Current Sprint**: บอร์ดเดียวกัน กรอง Sprint ปัจจุบัน + ปุ่มจัดการ Sprint (สร้าง เริ่ม ปิด)
- **UAT Release**: ตารางจัดกลุ่มตามรอบ UAT (ใหม่สุดบน) แถว: ref ชื่อ ระบบ สถานะ Type Severity รอบ Prod; Ticket ไม่มีรอบ UAT ไม่แสดง; เลือกหลายใบแล้ว "ย้ายไปรอบ…"
- **Agent Queue**: Ticket queued จัดกลุ่มตาม Assignee (+ "ไม่มี Assignee") เรียงตามคิวเดิม ใบที่ถูกบล็อกท้ายกลุ่ม
- Drawer ของ Ticket: แก้ช่องใหม่ได้ + ปุ่ม "รอบใหม่วันนี้" เติม N ถัดไป

## Migration

- migration ใหม่ใน `src/db.ts`: ตาราง `sprints` + `ALTER TABLE tickets ADD COLUMN sprint_id / uat_release / prod_release / severity / type` (ว่างได้ทั้งหมด)
- ย้อนกลับ: `scripts/rollback-sprint-fields.ts` — สำรองไฟล์ DB ก่อน แล้ว DROP COLUMN / DROP TABLE และลด `user_version` กลับ; ระบุในการ์ดและ PR

## Out of scope

deploy production, Cloudflare / DNS, ผูกรอบ UAT กับสถานะ (Q8 ค.), ตรวจ deploy จริง
