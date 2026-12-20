# 01: ช่อง Sprint / รอบ UAT / รอบ Prod / Severity / Type / Assignee ใน Board Core, REST และ MCP

**What to build:** Ticket มีช่องใหม่ตาม spec, Sprint ใช้ร่วมทั้งบอร์ด (เจ้าของสร้าง เริ่ม ปิด), MCP ตั้งและกรองช่องใหม่ได้ และแผนรับช่องใหม่ได้ — โดยสถานะและเครื่องมือเดิมทำงานเหมือนเดิม

Spec: `../spec.md`

**Blocked by:** —

**Status:** done

- [x] migration (ตาราง `sprints` + คอลัมน์ว่างได้ใน `tickets`) และ `scripts/rollback-sprint-fields.ts` (สำรอง DB ก่อน)
- [x] domain: `SEVERITIES`, `TICKET_TYPES`, รูปแบบรอบ UAT / Prod (ตรวจวันที่จริง), `Ticket` มี sprint / uatRelease / prodRelease / severity / type
- [x] Sprint: สร้าง (ชื่อเริ่มต้น), แก้, เริ่ม (active ทีละหนึ่ง), ปิด (`moveTo`), อ่าน — REST ของเจ้าของ
- [x] เจ้าของแก้ช่องใหม่ผ่าน REST เดิมของ Ticket + ย้าย Ticket หลายใบไปรอบ UAT อื่น
- [x] MCP `set_card_fields`, `list_sprints`; `list_cards` กรอง sprint / assignee / type; `create_plan` / `revise_plan` รับช่องใหม่
- [x] Activity หนึ่งบรรทัดต่อการเปลี่ยน
- [x] test ผ่าน HTTP: ช่องใหม่, Sprint, ตัวกรอง, แผน, Ticket เก่า (ช่องว่าง) และเส้นทางสถานะเดิม (Agent ตั้ง done / on-staging ไม่ได้)

## Comments

### 2026-12-20 — implementer (branch `feat/sprint-board-01`)

สร้างแล้ว (test ผ่าน HTTP ทั้งหมด: `bun test` 545 pass, `bun run typecheck` ผ่าน)

- **Migration 24** (`src/db.ts`, `SPRINT_FIELDS_VERSION = 24`): ตาราง `sprints` + `tickets.sprint_id / uat_release / prod_release / severity / type` ว่างได้ทั้งหมด ไม่มี REFERENCES (เพื่อให้ DROP COLUMN ได้) — Ticket เก่าได้ null
- **ย้อนกลับ**: `bun scripts/rollback-sprint-fields.ts <path ของ board.sqlite>` (หยุดบอร์ดก่อน) — ทำงานเฉพาะไฟล์ที่ schema = 24, สำรองด้วย `VACUUM INTO <file>.before-sprint-rollback-<เวลา>.sqlite` ก่อน แล้ว DROP คอลัมน์ / ตาราง และลด `user_version` เป็น 23 · ต้องระบุ path เอง ไม่มีค่าเริ่มต้น · test: `test/rollback-sprint-fields.test.ts` (ไฟล์ชั่วคราวของ test board เท่านั้น)
- **domain** (`src/core/domain.ts`): `SEVERITIES`, `TICKET_TYPES`, `SPRINT_STATES`, `Sprint`, `TicketSprint`, `parseRelease(kind, label)`, `nextRelease(kind, date, existingLabels)` (สำหรับปุ่ม "รอบใหม่วันนี้" — ยังไม่มี test ผ่าน HTTP), `Ticket` มี `sprint: {id,name}|null`, `uatRelease`, `prodRelease`, `severity`, `type` · Assignee ยังเป็น `by`
- **Sprint** (`src/core/sprints.ts`, `src/core/sprint-lookup.ts`, REST `src/http/sprints-rest.ts`):
  - `GET /api/sprints` → `{ sprints, current }` (เรียง start แล้ว id)
  - `POST /api/sprints` `{ start, end, name? }` → 201 `{ sprint }` — ไม่ใส่ชื่อได้ `Sprint N (21–27 ธ.ค.)` / `Sprint N (28 ธ.ค.–3 ม.ค.)` ชื่อซ้ำ = 409
  - `GET|PATCH /api/sprints/:id` `{ name?, start?, end? }`
  - `POST /api/sprints/:id/start` — มี active อื่นอยู่ = 409, ปิดแล้ว = 409
  - `POST /api/sprints/:id/close` `{ moveTo: id | null }` (ต้องส่ง moveTo) → `{ sprint, moved: [refs] }`
  - Activity ของ Sprint ไม่ผูกระบบ (`project` null, actor me) เช่น `ปิด Sprint 1 (…) — ย้าย POS-2, POS-3 ไป Sprint 2 (…)` · change event `sprint.updated`
- **Ticket (เจ้าของ)**: `POST /api/projects/:code/tickets` และ `PATCH /api/tickets/:ref` รับ `sprint` (id | ชื่อ | "current" | null), `uatRelease`, `prodRelease`, `severity`, `type` (null หรือ "" = ล้าง), `by` · Sprint ที่ปิดแล้ว = 409
- **ย้ายหลายใบไปรอบ UAT**: `POST /api/uat-releases/move` `{ refs: [...], to: "uat-…" | null }` → `{ tickets }` — Activity หนึ่งบรรทัดต่อระบบ สถานะไม่เปลี่ยน
- **MCP** (`src/http/mcp-tracker.ts`, `src/core/tracker.ts`): `set_card_fields { ref, sprint?, uatRelease?, prodRelease?, severity?, type?, assignee? }` → `{ card }` (key อื่นรวม status = invalid); `list_sprints {}` → `{ sprints, current }`; `list_cards` รับ `sprint`, `assignee` (ชื่อเต็ม ไม่สนตัวพิมพ์), `type`; `create_plan` / `revise_plan` รับช่องเดียวกับ set_card_fields ต่อ Ticket
- **Activity**: หนึ่งบรรทัดต่อช่องที่เปลี่ยน (`fieldChanges` ใน `src/core/tickets.ts`): `POS-1 → Sprint 5`, `POS-1 ออกจาก Sprint 5`, `POS-1 → รอบ UAT uat-…`, `POS-1 ถอดรอบ UAT`, `… รอบ Prod …`, `POS-1 Severity → High`, `POS-1 Type → Bug`, `POS-1 Assignee → x`, `ล้าง …` — ของเจ้าของเป็น actor me, ของ Agent เป็นชื่อ Agent; ไม่ลง history
- AGENT_MOVES ไม่แตะ · test ยืนยันว่า Agent ตั้ง done / on-staging ไม่ได้ และตั้งรอบ UAT / Prod ไม่เปลี่ยนสถานะ (`test/sprint-mcp.test.ts`)

ที่เปลี่ยนจากเดิม
- เจ้าของแก้ Assignee ตอนนี้ลง Activity เป็น `<ref> Assignee → x` แทนการรวมใน `แก้ <ref>: ผู้ทำ`
- `test/plans.test.ts` (test round ของแผน) ต้อง DROP ของ migration 24 ด้วย เหมือนทุก migration ก่อนหน้า

สำหรับ ticket 02 (UI)
- ยังไม่มี endpoint รวม Ticket ทุกระบบ: ตอนนี้ต้องดึง `/api/projects/:code/tickets` ทีละระบบ (หรือเพิ่ม `GET /api/tickets?sprint=&type=&assignee=` ใน 02)
- เรียง severity ใช้ลำดับใน `SEVERITIES` (Critical ก่อน) · "รอบใหม่วันนี้" ใช้ `nextRelease("uat", today, labelsที่มี)`
- `set_card_fields` ไม่ทำให้ Agent "ถือ" Ticket (ไม่ผ่าน `holding`) เพราะเป็นข้อมูลประกอบ ไม่ใช่งาน
