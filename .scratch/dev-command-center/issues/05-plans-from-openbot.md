# 05: แผนจาก OpenBot

**What to build:** ฉันคุยแผนกับ OpenBot จนนิ่ง แล้ว OpenBot เรียก `create_plan` — Ticket เข้ามาเป็น **Draft** พร้อมแถบ "OpenBot ส่งแผน" บนหน้าแรกและหน้าระบบ ฉันเปิดหน้าตรวจแผน แก้ชื่อ AC priority Blocked by เลื่อนลำดับ ลบ แล้ว **อนุมัติทั้งหมด** หรือ **อนุมัติที่เลือก** ให้เข้าคิว หรือ **ส่งกลับให้ OpenBot แก้** พร้อมความเห็น ถ้าเป็นไอเดียใหม่ แผนจะสร้างระบบใหม่ในเฟส Idea ให้ด้วย

**Blocked by:** 02 — Tickets ของระบบ + หน้าระบบ, 03 — Agent + MCP endpoint + Activity, 15 — ย้ายหน้าเว็บมาใช้ Web Awesome

**Status:** done

- [x] `create_plan(project | newProject, title, note, tickets[])` สร้าง Ticket สถานะ draft ผูกกับแผน; `newProject` สร้างระบบใหม่ (เฟส Idea)
- [x] Ticket draft ไม่นับใน progress และไม่ออกใน `list_cards(queued)`
- [x] แถบแผน (การ์ดสี marigold ตาม `DESIGN.md`) ขึ้นบนหน้าแรกและหน้าระบบที่มีแผนรอตรวจ; Draft แสดงท้ายคอลัมน์ต้องทำพร้อมปุ่มอนุมัติ
- [x] หน้าตรวจแผน: แก้ชื่อ AC priority Blocked by, เลื่อนขึ้น/ลง, ลบ, เลือกบางใบ
- [x] อนุมัติทั้งหมด / อนุมัติที่เลือก → Ticket เป็น queued; แผนหายเมื่อไม่มี draft เหลือ
- [x] ส่งกลับให้แก้พร้อมความเห็น → แผนเป็นสถานะ revising และ Agent อ่านความเห็นได้
- [x] `revise_plan(planId, tickets…)` แทนที่/เพิ่ม draft ของแผนเดิม แล้วแผนกลับมารอตรวจ
- [x] test ครอบ: create → draft, newProject, อนุมัติบางใบ/ทั้งหมด, ส่งกลับ → revise

## Comments

- 2026-12-16 — Implemented. Board Core `src/core/plans.ts` (`createPlans`) holds the rules. The vocabulary is in `src/core/plan-domain.ts`. MCP tools are in `src/http/mcp-plans.ts` (`create_plan`, `get_plan`, `revise_plan`, group "ผู้วางแผน", write scope via `desk.authorize`). REST is `src/http/plans-rest.ts`: `GET /api/plans[?project=]` (open plans only), `GET /api/plans/:id`, `POST …/approve {refs?}`, `POST …/send-back {comment}`, `POST …/order {refs}` and `DELETE …/tickets/:ref`. A draft's fields are edited through the existing `PATCH /api/tickets/:ref`. The migration appended after 04's adds `plans` plus `tickets.plan_id` / `plan_order`. Plan status is `pending` / `revising` / `closed`. `closed` is never stored: it is derived when a pending plan has no draft left, so it also closes when the owner moves the last draft by hand. `blockedBy` in a plan may be a ref, or the 1-based position of an earlier Ticket in the same call. Approving queues drafts in plan order, so the order the owner sets is the approval order that 04's queue sorts by. Tickets created or edited by an Agent (`actor` = the Agent's name, which is now the `Actor` type) no longer log as "me"; the Agent's line is written by `desk.logProgress`. Changes published: `plan.submitted` (with toast, also sent on `revise_plan`), `plan.updated`, `plan.revising`, `ticket.deleted`. UI is in `public/plans.ts`: a marigold accent card (`--plan-bar-*` tokens in `theme.css`) on the Command Center and the ระบบ page, a review dialog (title, AC, priority, Blocked by, ↑/↓, delete, tick to select, approve selected / all, send back with a comment) and an "อนุมัติ <ref> เข้าคิว" button under each draft in the ต้องทำ column. Tests: `test/plans.test.ts` (22, HTTP/MCP only). Checked in a real browser in light mode: plan bar, new-project bar, reorder, inline title edit, approve selected, send back → revising bar, live arrival of a `revise_plan`, and per-draft approve. After merging 04 and 10, also checked the bar on the new overview (above the number strip, through the `banner` hook in `OverviewContext`), dark mode, and approve-all from the dialog.
  - **AC "ไม่ออกใน `list_cards(queued)`":** tested against 04's tool. Drafts are absent until approved, then follow the plan order the owner set.
  - **Hook for ticket 09:** `plans.sendBack()` in `src/core/plans.ts` publishes `plan.revising` with the plan (`agent.id`, `feedback`). Wake the plan's Agent there, either by subscribing to that change or by calling the waker next to the publish, using `openbot-cli run <agent> <comment> --id plan-<id>-<updatedAt>`.
