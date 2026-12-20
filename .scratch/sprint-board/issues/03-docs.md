# 03: เอกสาร Sprint Board

**What to build:** AGENTS.md ชี้ spec / ไฟล์หลัก, README อธิบายหน้า Sprint และ Backlog = draft / Ready = queued, คำอธิบายเครื่องมือ MCP ใหม่ในเอกสารของ Agent

Spec: `../spec.md` · GLOSSARY อัปเดตแล้วตอน grill (2026-12-20)

**Blocked by:** 01, 02

**Status:** done

- [x] AGENTS.md: บรรทัด Sprint Board
- [x] README: หน้า Sprint, migration + สคริปต์ย้อนกลับ
- [x] คำแนะนำ Agent (agent-instructions) พูดถึง `set_card_fields` / `list_sprints`

## Comments

### 2026-12-20 — implementer (branch `feat/sprint-board-03`)

- **AGENTS.md**: bullet "Sprint Board" ต่อจาก staging (UAT) ชี้ spec / tickets, domain, Sprint, REST, MCP, หน้า `public/sprint.ts`, migration 24 + `scripts/rollback-sprint-fields.ts` และ test ทั้ง 6 ไฟล์
- **README.md**: หัวข้อ "หน้า Sprint" — 4 แท็บ, Backlog = `draft` / Ready = `queued`, ช่องใน drawer, migration 24 และวิธีย้อนกลับ (หยุดบอร์ด → `bun scripts/rollback-sprint-fields.ts <devboard.sqlite>` จาก repo, ไฟล์สำรอง, ต้องใช้ binary เวอร์ชันก่อนหน้าต่อ)
- **คำแนะนำ Agent**: `agentInstructions()` (`src/core/agent-instructions.ts`) ทั้งสองบทบาทพูดถึง `devboard.list_sprints` / `devboard.set_card_fields`; implementer บอกตัวกรอง `sprint` / `assignee` / `type` ของ `list_cards`; planner บอกว่า Ticket ในแผนรับช่องเดียวกัน · `INSTRUCTIONS` ของ MCP (`src/http/mcp.ts`) เพิ่มหนึ่งประโยค · test `test/agent-instructions.test.ts`, `test/agents.test.ts` (เขียนก่อน เห็น fail แล้วจึงแก้)
