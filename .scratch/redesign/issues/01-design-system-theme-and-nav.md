# 01: ระบบดีไซน์ ธีม และเมนู 7 ช่อง

**What to build:** วางรากของดีไซน์ Daily Brief ให้ทั้งบอร์ด: `DESIGN.md` ฉบับใหม่, token ของธีมสว่างและธีมมืดโทนอุ่นตาม mockup, ไอคอนแทน emoji, helper ที่หลายหน้าใช้ร่วม และหัวเว็บที่มีเมนู 7 ช่อง (วันนี้ · รอคุณ · ต้องโฟกัส · ระบบ · คิว · คลังโน้ต · Agents) ที่จัด view เดิมเป็น sub-tab — เมื่อเสร็จ ทุกหน้าที่มีอยู่ใช้สี ตัวอักษร และรูปทรงใหม่ทันที และเดินทางผ่านเมนูใหม่ได้ครบ แม้ยังไม่ได้จัด layout รายหน้า (ticket 02–11)

ดู spec: `.scratch/redesign/spec.md` หัวข้อ "ระบบดีไซน์", "Component", "การนำทางและ route" · mockup: `.scratch/redesign/c-daily-brief.html`

**Blocked by:** — (เริ่มได้เมื่อ merge ที่ค้างใน working tree เสร็จ)

**Status:** ready-for-agent

- [ ] `DESIGN.md` เขียนใหม่เป็น style reference "Daily Brief": สี (canvas, paper, sunk, เส้น, ink 3 ระดับ, primary สีเดียว, สีเน้น coral / sun / mint / lilac / sky แบบเข้ม + อ่อน + สีตัวอักษร), ความหมายของสี, รูปทรง (pill, การ์ด 16px, การ์ดเด่น 18–22px), ตัวอักษร sans + serif สำหรับเนื้อหาเชิงอ่าน (font stack ของระบบ ไม่ bundle font ใหม่), pattern หัวหน้าแบบประโยค, กฎเงา, ธีมมืด — คงกฎ "ห้าม emoji ใน UI"
- [ ] token ธีมสว่างและ `.wa-dark` ตาม mockup ทั้ง token ของ Web Awesome และ token ของบอร์ด; ปุ่มสลับธีมเดิมใช้ได้
- [ ] ไอคอนที่ดีไซน์ใหม่ใช้ (ชนิด todo, เครื่อง, รัน, ปิด, ลิงก์ ฯลฯ) ลงทะเบียนใน icon library ของ kit เป็น data URI
- [ ] helper ใช้ร่วม: pill ตามความหมายสี, แถบขั้นตอน pick-task, avatar ของ Agent, หัวหน้าแบบประโยค (บรรทัดเล็ก + หัวเรื่องที่มีแถบไฮไลต์ + ประโยครอง serif)
- [ ] หัวเว็บ: แบรนด์, เมนู 7 ช่องแบบ segmented พร้อมตัวนับ (รอคุณสี coral), สถานะเชื่อมต่อสด, สลับธีม, จดโน้ต (N), "ระบบใหม่"; ติดด้านบนแบบโปร่งเบลอ
- [ ] sub-tab ของ "ระบบ" (การ์ด / ตาราง · Phase Pipeline · Roadmap) และ "Agents" (Agents · ความเคลื่อนไหว · เครื่อง · เชื่อมต่อ Agent) สลับ view เดิมได้; เมนูที่ active คือเมนูที่มี view ปัจจุบัน
- [ ] route เดิมทุกตัวยังพาไปหน้าที่ถูก (`#/overview`, `#/inbox`, `#/pipeline`, `#/attention`, `#/roadmap`, `#/queue`, `#/notes`, `#/activity`, `#/agents`, `#/p/<code>`, `#/p/<code>/<ref>`); เพิ่ม `#/today` เป็น placeholder ที่ ticket 04 เติม — ระหว่างนี้ `#/` ยังไปหน้าเดิม
- [ ] `test/page.test.ts`: assert token ใหม่ (primary และ canvas ทั้งสองธีม) แทน Notion Blue / `#f6f5f4`, เพิ่ม `wa-drawer` ในรายการ component, และ test ใหม่ว่าข้อความ UI ที่บอร์ดเขียนเองใน bundle ไม่มี emoji (Extended_Pictographic) โดยไม่รวมโค้ดของ kit
- [ ] `bun test`, `bun run typecheck`, `bun run build` ผ่าน โดยไม่แก้ test อื่น
- [ ] ตรวจด้วยมือ: ทุกหน้าเดิมเปิดได้ผ่านเมนูใหม่ทั้งสองธีม ไม่มีสีหรือข้อความที่อ่านไม่ออก
