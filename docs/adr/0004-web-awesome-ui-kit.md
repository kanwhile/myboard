# ADR-0004: ใช้ Web Awesome เป็น UI kit ของหน้าเว็บ

- สถานะ: ตัดสินแล้ว
- วันที่: 2026-12-16
- เกี่ยวข้อง: ADR-0001 (Bun ในเครื่อง), ADR-0002 (binary ไฟล์เดียว, ใช้ได้ offline)

## บริบท

หน้าเว็บของบอร์ดใน ticket 01–03 เขียนด้วย TypeScript ล้วนและ CSS ที่เขียนเองทุก component (ปุ่ม, dialog, tab, badge ฯลฯ) เจ้าของต้องการให้ใช้ component จาก UI kit แทน เพื่อให้ component สม่ำเสมอ เข้าถึงได้ (a11y) และไม่ต้องเขียนซ้ำทุก ticket

ตัวเลือก: shadcn/ui (ต้องย้ายหน้าเว็บเป็น React + Tailwind), Shoelace (Web Components แต่อยู่ในโหมดดูแลอย่างเดียว), **Web Awesome** (รุ่นต่อจาก Shoelace, Web Components, ไม่ผูก framework)

## การตัดสินใจ

- ใช้ **Web Awesome** เป็น component ทุกตัวที่ kit มี: button, dialog, input, select, textarea, checkbox, tab group, badge, tag, card, callout, progress bar, dropdown, tooltip, icon, toast/alert
- คงหน้าเว็บเป็น TypeScript ล้วน (ไม่เพิ่ม framework) — Web Components ใช้กับโค้ดเดิมได้โดยตรง
- **ธีม**: ผูก CSS custom properties ของ Web Awesome กับ design tokens ใน `DESIGN.md` (สี brand = Notion Blue, พื้นหลัง paper warmth, radius การ์ด 12px / ปุ่ม 8px / pill 9999px, ฟอนต์ Inter + IBM Plex Sans Thai) รวมถึงโหมดมืด
- **Bundle ไว้ในตัว** ด้วย Bun ไม่โหลดจาก CDN เพื่อให้ binary ไฟล์เดียวทำงาน offline ได้ (ADR-0002); นำเข้าเฉพาะ component ที่ใช้
- CSS ที่เขียนเองเหลือเฉพาะ layout และสิ่งที่ kit ไม่มี (บอร์ด Kanban ลากวาง, แถบขั้นตอน `pick-task`, การ์ดระบบ)

## ผลที่ตามมา

- ต้องย้ายหน้าเว็บที่มีอยู่ (Command Center, หน้าระบบ, Agents, dialog ต่าง ๆ, Activity) มาใช้ kit — ticket 15 และ ticket UI ที่ยังไม่เริ่ม (04, 05, 10) รอ ticket 15
- ticket ที่กำลังทำอยู่ด้วย UI แบบเดิม (06, 08) merge ได้ตามปกติ แล้ว ticket 15 ย้ายให้ทีเดียว
- test ยังผ่าน seam HTTP API เดิม — การเปลี่ยน UI kit ไม่กระทบ test ของ server
- เพิ่ม dependency หนึ่งตัว (Web Awesome) ที่ต้องอัปเดตตามเวอร์ชัน
