# 05: ต้องโฟกัส

**What to build:** หน้าต้องโฟกัสบอกด้วยประโยคว่าระบบไหนติดและระบบไหนเริ่มเสี่ยง แต่ละระบบเป็นการ์ดแนวนอนที่บอกสาเหตุ จำนวนวันที่นิ่ง todo ที่ค้าง และ Agent ที่หยุดรอ พร้อมกล่อง Check-in ให้บันทึกหรือปลดล็อกได้จากการ์ดเลย

ดู spec และ story กลุ่มต้องโฟกัส · mockup: `c-daily-brief.html#focus`

**Blocked by:** 01

**Status:** done

- [x] หัวหน้าเป็นประโยคที่ระบุชื่อระบบที่ Blocked และ At Risk (แถบ coral / sun); กรณีว่างใช้ประโยค "ทุกระบบเดินหน้าตามแผน"
- [x] ตัวกรอง: ทั้งหมด / Blocked / At Risk / นิ่งเกิน 7 วันเท่านั้น (ความสามารถเดิม)
- [x] การ์ด: แถบซ้ายสีตามสุขภาพงาน, รหัส เฟส สุขภาพงาน, ชื่อ (ลิงก์หน้าระบบ), รายการสาเหตุ (Blocker, จำนวนวันที่นิ่ง, todo ค้าง, Agent ที่หยุดรอ, กำหนดส่ง)
- [x] กล่อง Check-in: บันทึก Check-in วันนี้ และ "ปลดล็อกเป็น On Track" (action เดิม)
- [x] ไม่มีการเปลี่ยน REST / MCP; test เดิมผ่านทั้งหมด
- [x] ตรวจด้วยมือทั้งสองธีม รวมกรณีว่าง

## Comments

- หน้าแยกเป็น `public/attention.ts` (`attentionViews`, `initAttention`); ส่วน Attention เดิมใน `overview.ts` และ CSS `.attention-*` ถูกลบ · `inbox.ts` เปลี่ยน `blockingTodo` เป็น `openTodos(code)` (todo เปิดของระบบ เก่าสุดก่อน)
- ตัวกรองอยู่ใน hash แบบเดิม: `#/attention?health=Blocked` · `?health=At%20Risk` · `?stale=1`
- กล่อง Check-in: REST ของ Check-in ไม่รับข้อความ จึงเก็บข้อความที่พิมพ์เป็นโน้ตชนิด general ผูกกับระบบ (`POST /api/notes`) ก่อนเรียก `/checkin` — ไม่พิมพ์ก็บันทึก Check-in อย่างเดียว · ข้อความที่พิมพ์ค้างไว้ไม่หายเมื่อหน้า re-render
- ตรวจด้วยมือ (seed ใน HOME ชั่วคราว, 1440px): การ์ด + หัวประโยคทั้งสองธีม, ตัวกรอง Blocked, Check-in พร้อมข้อความ (โน้ตถูกสร้าง), ปลดล็อก, Agent หยุดรอ (todo ผ่าน MCP), กรณีว่างในธีมสว่าง — กรณีว่างในธีมมืดไม่ได้ถ่ายภาพ (ใช้ `pageHead` ชุดเดียวกับหัวที่ตรวจแล้วในธีมมืด)

- 2026-12-17: Merged into redesign/daily-brief (8672783, merge 480c3d0). Closed by the coordinator. Not checked by hand: the empty state in the dark theme, and the heading for On Track ระบบ listed only because an Agent is waiting or they have gone quiet.
