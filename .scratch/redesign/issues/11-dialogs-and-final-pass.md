# 11: Dialog และเก็บงานสุดท้าย

**What to build:** dialog ทั้งสาม (เพิ่มระบบ, จดโน้ต, ตรวจแผน) ได้หน้าตาใหม่ตาม mockup, CSS ที่ไม่มีหน้าไหนใช้แล้วถูกลบ, เอกสารชี้ไปดีไซน์ใหม่ และทั้งบอร์ดผ่านการตรวจด้วยมือครบทุกหน้าในทั้งสองธีม

ดู spec หัวข้อ "Testing Decisions" และ "Further Notes" · mockup: ปุ่ม "ระบบใหม่", ปุ่มจดโน้ต / คีย์ N, และหน้าแผนใน `c-daily-brief.html`

**Blocked by:** 01, 02, 03, 04, 05, 06, 07, 08, 09, 10

**Status:** done

- [x] dialog เพิ่มระบบ: มุมมน 22px, ชิปเลือกเฟสและสุขภาพงาน, ช่องเดิมครบ, validation เดิม
- [x] dialog จดโน้ต: ชิปเลือกชนิด, หัวข้อ, เนื้อหา markdown, ผูกระบบ, การมองเห็น, คำเตือนความลับ, คำใบ้ ⌘/Ctrl+Enter
- [ ] dialog ตรวจแผน: หัวแผนพื้น lilac (ผู้วางแผน, รอบที่, คำอธิบาย, ความเห็นล่าสุดของเจ้าของ), รายการ draft ที่เรียง แก้ ลบได้, footer เป็นแถบ "ขอแก้ / อนุมัติทั้งหมดเข้าคิว"
- [x] ลบ CSS / helper ที่ไม่มีหน้าไหนใช้หลังการออกแบบใหม่
- [x] AGENTS.md: "Mockup อ้างอิง" ชี้ `.scratch/redesign/c-daily-brief.html` และ "Design tokens" ชี้ `DESIGN.md` ฉบับใหม่
- [x] `bun test`, `bun run typecheck`, `bun run build` ผ่าน
- [x] ตรวจด้วยมือครบตามรายการใน spec หัวข้อ Testing Decisions (ทุกเมนู ทุก sub-tab กองรอคุณ หน้าระบบ drawer 6 สถานะ dialog ทั้งสาม empty state) ทั้งสองธีม ที่ 1440 และ 1100px — บันทึกผลใน Comments ของ ticket นี้

## Comments

- ตรวจด้วยมือ (seed ใน HOME ชั่วคราว + Agent 4 ตัว todo ครบ 5 ชนิดผ่าน MCP แผน 1 ใบที่ถูกส่งกลับแล้วแก้มา, ธีมสว่างและมืด, 1440px และ 1100px, ใน `bun start` และ binary จาก `bun run build`):
  - ทุกเมนูและทุก sub-tab (วันนี้ รอคุณ ต้องโฟกัส ระบบ: การ์ด / ตาราง / Pipeline / Roadmap, คิว, คลังโน้ต, Agents: Agents / ความเคลื่อนไหว / เครื่อง / เชื่อมต่อ) ทั้ง 4 ชุดธีม × ความกว้าง ไม่มีหน้าไหนล้นแนวนอน
  - หน้าระบบ ทุกแท็บ (Tickets ไทม์ไลน์ โน้ต Agent) ทั้งสองธีม
  - drawer 6 สถานะ (todo INV-POS-5, draft -6, กำลังทำ -3, ถูกบล็อก -4, รีวิว -2, done -1) ที่ 1440 สว่าง และ 1100 มืด ปุ่มท้ายถูกตามสถานะ
  - กองรอคุณ: S ข้าม, กระโดดจากแถบข้าง, decision เลือก + เหตุผล + ⌘Enter (คำตอบ "เลือก: 3 ปี — เหตุผล: …" และได้โน้ต), todo ใหม่จาก MCP ขณะพิมพ์ (ข้อความไม่หาย toast ขึ้น todo ใหม่เข้ากองหลังส่ง), ปิด todo หน้าจาก REST → แถบ "เรื่องนี้ถูกปิดแล้ว", หมดกอง ทั้งสองธีม — แผ่น manual ไม่ได้เปิดเป็นแผ่นหน้า (ticket 03 ตรวจแล้ว)
  - dialog ทั้งสามในทั้ง 4 ชุด: เพิ่มระบบ (ส่งว่าง → validation ของ browser, กรอกแล้วเลือกชิป Testing / UAT + At Risk → บันทึกถูก), จดโน้ต (ชิปชนิด → decision, ⌘Enter, เนื้อหาที่ดูเหมือนความลับ → dialog แสดงคำเตือน), ตรวจแผน (✎ แก้, เอาติ๊กออก → ปุ่ม "อนุมัติที่เลือก (2)", ↑ เรียงใหม่, ความเห็นที่พิมพ์ค้างอยู่รอด re-render)
  - empty state บนบอร์ดว่าง (HOME ชั่วคราวอีกชุด) ทุกหน้า ทั้งสองธีม
- แก้ระหว่างตรวจ: โน้ตใหม่ที่มีคำเตือนความลับทำ dialog ปิดแทนที่จะแสดงคำเตือน · ชิปที่เลือกและตัวเลือก decision ในกองไม่มีพื้นใน binary (Bun minifier ทิ้ง `:state(checked)` และ `wa-radio` ไม่ใส่ attribute `checked` — ใช้ `[aria-checked="true"]` แทน) · การ์ด Kanban ของผู้ถือที่ไม่ใช่ Agent ที่เชื่อมต่อขึ้น AG (ใช้ `kindOf`) · ปุ่มแนบไฟล์ใน drawer เป็นแท่งแคบ
- ยังไม่ได้ทำ: "รอบที่" บนหัวแผน — แผนไม่มี field นับรอบ (ต้องเพิ่ม REST) หัวแผนแสดง "ส่งแผน · เวลา · แก้ล่าสุด" และป้าย "แก้แล้ว" / "รอ … แก้" ข้างความเห็นล่าสุดแทน ช่องนี้จึงไม่ติ๊ก
- ของใหม่: `choiceChips(choices)` ใน `public/kit.ts` คู่กับ `<wa-radio-group class="choice">` (CSS ท้าย `app.css`) · `.dlg-title` / `.dlg-hint` สำหรับหัว dialog ที่มีคำใบ้ · `test/dialogs-page.test.ts`
- ลบแล้ว: `renderProjectTodos` และ handler ของกล่อง todo เดิม, `projectTodos` (ใช้ `openTodos` แล้วเรียงเอง), `renderProjectAgents`, `renderProjectNotes` + note row, `MENU_VIEWS`, `healthTone` / `statusTone` / `priorityTone` / `updatedLabel`, CSS ของ class ที่ไม่มีหน้าไหนวาด และ alias สีที่ไม่มีใครอ่านใน `theme.css`
- ปัญหาที่เห็นแต่ไม่ได้แก้ (ใหญ่กว่างานนี้): ตารางระบบที่ 1100px คอลัมน์กำหนดส่งถูกตัด ต้องเลื่อนแนวนอน · ต้องโฟกัสบนบอร์ดว่างขึ้นหัวว่า "ทุกระบบเดินหน้าตามแผน" ทั้งที่ยังไม่มีระบบ · dialog ตรวจแผนยังเปิดค้างเมื่อเปลี่ยน route ด้วย hash


- 2026-12-17: Merged into redesign/daily-brief (c89e7de). Closed by the coordinator. "รอบที่" on the ตรวจแผน dialog is not built, because plans have no round field. Open issues for the code review: the ระบบ table cuts off กำหนดส่ง at 1100px, ต้องโฟกัส says "ทุกระบบเดินหน้าตามแผน" on an empty board, and the ตรวจแผน dialog stays open when only the hash changes.

- 2026-12-18: ตรวจด้วยมือเพิ่ม 3 เรื่อง (branch `redesign/manual-check`) ใน Chromium headless ผ่าน Playwright เพราะ browser ที่จับคู่ไว้ไม่ได้ต่ออยู่ · บอร์ด seed บนพอร์ต 4611 ใน HOME ชั่วคราว · ทั้งสองธีม ที่ 1440px และ 1100px
  - drawer ส่วนการรัน: ใส่การรันลง `ticket_runs` ตรง ๆ และใช้เครื่องจริงจาก `POST /api/machines` (mac-mini ส่ง heartbeat ผ่าน `/api/runner/heartbeat`, studio ไม่ได้ต่อ) ไม่ได้เปิด OpenCode · ผ่าน: กำลังรันบนเครื่องนี้ (INV-POS-3), กำลังรันบน mac-mini (PAY-GW-3), ขาดการติดต่อบน studio (PAY-GW-2: คำอธิบาย + ปุ่ม "ถอดเครื่อง studio"), หยุดกลางทาง (INV-POS-5: "รันต่อ" ล็อกที่ mac-mini · เครื่องเดิม, INV-POS-4: รอ INV-POS-2), จบแล้ว (INV-POS-2) · bug: icon ของ "ดู log" และของส่วน Pull request ไม่ขึ้น เพราะชื่อไม่อยู่ใน `ICONS` → แก้แล้ว พร้อม test ใน `test/page.test.ts` ที่ตรวจชื่อ icon ใน bundle
  - แผ่น manual เป็นแผ่นหน้าของกองรอคุณ: แผ่นขึ้นถูก, "ทำแล้ว" ส่งแล้ว todo ปิด ("ทำครบแล้ว"), แผ่นถัดไปขึ้นมา · bug: ติ๊ก checklist ข้อสุดท้าย บอร์ดปิด todo แล้ว แต่แผ่นยังค้างพร้อมแถบ "ถูกปิดแล้ว (ตอบหรือปิดจากที่อื่น)" → แก้แล้ว ตอนนี้แผ่นเคลื่อนออกเหมือนกด "ทำแล้ว" · แผ่น manual แสดง `where.place` แล้ว · รายละเอียดยังเป็นข้อความธรรมดา ไม่ใช่ markdown (เหมือน inbox เดิม) · "ลบ" ยังไม่มี เพราะ todo ไม่มี action นี้ (ดู ticket 03)
  - Phase Pipeline (`#/pipeline`): ลากการ์ดด้วยเมาส์ข้ามคอลัมน์ ▶ และ ◀ เปลี่ยนเฟสได้ (`PATCH` 200) และทุกครั้งขึ้นใน ความเคลื่อนไหว ("เปลี่ยนเฟสเป็น …") · bug: ที่ 1100px คอลัมน์สุดท้ายถูกตัด 28px → แก้ด้วย minmax(160px)
  - ไม่ได้ตรวจ: ไม่ได้กด "รัน" / "รันต่อ" จริง (กันไม่ให้ไปเรียก OpenCode หรือตัวรันจริง) · console มี 404 หนึ่งรายการต่อหน้า ซึ่งคือ `/favicon.ico`
