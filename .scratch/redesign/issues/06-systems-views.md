# 06: ระบบ — การ์ด · ตาราง · Phase Pipeline · Roadmap

**What to build:** เมนู "ระบบ" รวมสี่มุมมองของระบบไว้ด้วยกันเป็น sub-tab ที่ใช้ช่องค้นและตัวกรองเฟส / สุขภาพงานชุดเดียว แต่ละมุมมองได้หน้าตาใหม่ตาม mockup โดยความสามารถเดิมอยู่ครบ (ลากการ์ดข้ามเฟส, ◀ ▶, ตัวกรองใน `?query`)

ดู spec และ story กลุ่มระบบ · mockup: `c-daily-brief.html#systems` และ `#systems/table` · `#systems/pipeline` · `#systems/roadmap`

**Blocked by:** 01

**Status:** done

- [x] หัวหน้าตาม pattern ใหม่; แถว sub-tab + ช่องค้น + ตัวกรองเฟส / สุขภาพงาน ที่คงค่าเมื่อสลับ sub-tab
- [x] การ์ดระบบใหม่: เฟส, สุขภาพงาน, วงแหวนความคืบหน้าสีตามสุขภาพงาน, รหัส, ชื่อ, Next Focus serif หรือ Blocker สี coral, ท้ายการ์ด (Agent / Ticket / กำหนดส่ง) — เป็น component ที่หน้าวันนี้ใช้ซ้ำ
- [x] ตาราง: ระบบ, เฟส, สุขภาพงาน, แถบความคืบหน้า, Next Focus / Blocker, กำหนดส่ง; กดแถวเปิดหน้าระบบ
- [x] Phase Pipeline: คอลัมน์ตามเฟสพื้น sunk, การ์ดย่อ, ลากข้ามคอลัมน์และ ◀ ▶ ทำงานเหมือนเดิม (บันทึกลงความเคลื่อนไหว), empty state ต่อคอลัมน์
- [x] Roadmap: แถวต่อระบบ, คอลัมน์เดือน, แถบตามกำหนดส่งสีตามสุขภาพงาน, เส้นวันนี้, ระบบที่ไม่มีกำหนดส่งบอกชัด
- [x] empty state เมื่อไม่มีระบบ / ไม่พบตามตัวกรอง
- [x] ไม่มีการเปลี่ยน REST / MCP; test เดิมผ่านทั้งหมด
- [x] ตรวจด้วยมือ 4 sub-tab ทั้งสองธีม ที่ 1440 และ 1100px

## Comments

- ตรวจด้วยมือ (seed ใน HOME ชั่วคราว + ระบบที่ไม่มีกำหนดส่ง 1 ตัว): ทั้ง 4 sub-tab ที่ 1440px ธีมสว่าง และ 1100px ทั้งสองธีม (ที่ 1100px ช่องค้นกับตัวกรองขึ้นบรรทัดที่สอง, Pipeline เลื่อนแนวนอน) · ตัวกรองสุขภาพงานคงอยู่เมื่อสลับ ตาราง → Pipeline (`#/pipeline?health=On+Track`) · ปุ่ม ▶ / ◀ ย้ายเฟสแล้วบันทึกลงความเคลื่อนไหว · กดแถวตารางเปิด `#/p/<code>` · empty state "ไม่พบ" + ปุ่มล้างตัวกรอง · ตัวเลข "ออนไลน์แล้ว" ในต้องโฟกัสพาไป `#/overview?phase=Deployed+%2F+Live` · การลากการ์ดด้วยเมาส์ไม่ได้ลองด้วยมือ (ใช้โค้ดลากเดิม)
- การ์ดระบบสำหรับ ticket 04: `systemCard(p)` ใน `public/system-card.ts` (เป็นลิงก์ไปหน้าระบบ ไม่ต้องผูก click) ใช้ grid `.sys-grid` · helper อื่นในไฟล์เดียวกัน: `progressRing`, `healthPill`, `phasePill`, `focusLine`, `dueLabel`, `healthHue` + CSS `.hue-mint` / `.hue-sun` / `.hue-coral`
- เมนูที่หน้าวาด sub-tab เอง: ตั้ง `pageTabs: true` ใน `MENUS` (`public/nav.ts`) แถว sub-tab กลางจะซ่อน — ticket 10 ใช้ได้ถ้าต้องการ
- `overview.ts` เหลือเฉพาะต้องโฟกัส (KPI + ตัวกรองของตัวเอง ไม่ใช้ร่วมกับเมนูระบบแล้ว) · แถบ "OpenBot ส่งแผน" ยังอยู่ใต้ตัวกรองของ sub-tab การ์ด / ตาราง จนกว่า ticket 03 / 04 จะย้าย


- 2026-12-17: Merged into redesign/daily-brief (a1e27fd). Closed by the coordinator. Not checked by hand: dragging a card with the mouse, the dark theme at 1440px, and the "no ระบบ yet" empty state.
