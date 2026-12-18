# ADR-0006: ปุ่ม ▶ รัน สั่ง OpenCode เบื้องหลังจากบอร์ด

- สถานะ: ตัดสินแล้ว — ADR-0007 ให้รันบนเครื่องอื่นได้ผ่านตัวรันประจำเครื่อง
- วันที่: 2026-12-17
- เกี่ยวข้อง: ADR-0001 (Bun ในเครื่อง), ADR-0002 (binary + service)

## บริบท

ปุ่ม "หยิบ Ticket นี้" แค่ย้ายสถานะแล้วให้คัดลอกคำสั่ง `/pick-task` ไปวางเอง Ticket จึงขึ้นว่ากำลังทำทั้งที่ไม่มี Agent ทำ เจ้าของต้องการกดรันได้จากใน Ticket

ตัวเลือก: เปิด herdr tab ให้ `/pick-task` (เห็น terminal สด แต่ herdr ต้องเปิดอยู่ และ repo ต้องตั้ง `task-queue.md` + สกิลที่รู้จัก `devboard`), **`opencode run` เบื้องหลัง** (ไม่ต้องเปิดอะไรไว้ เปิด session ดูทีหลังได้)

## การตัดสินใจ

- บอร์ดสร้าง worktree `<repo>/.claude/worktrees/<ref>` บน branch `task/<ref>` (แตกจาก default branch ของ origin) แล้วรัน `opencode run --session <id ที่บอร์ดตั้ง>` ในนั้น — `--worktree` ของ OpenCode ใช้คู่ `--session` ไม่ได้และได้ detached HEAD
- process แยกจากบอร์ด (detached, log ลงไฟล์ใน `runs/` ข้างฐานข้อมูล) จึงไม่ตายเมื่อบอร์ด restart; บอร์ดตัวใหม่ตามดูต่อจาก pid + session id
- ใช้ `--auto` (ไม่ถามสิทธิ์) เพราะไม่มีคนเฝ้า — เจ้าของยอมรับว่า Agent รันคำสั่งในเครื่องได้ทุกอย่างที่ config ของ OpenCode ไม่ได้ห้าม worktree ไม่ใช่ sandbox
- prompt มีแค่ ref และขั้นตอนครบในตัว เนื้อ Ticket อ่านผ่าน MCP ในฐานะข้อมูล ไม่ต้องมีสกิลหรือ `task-queue.md` ใน repo
- รันได้เฉพาะ Ticket ที่เจ้าของอนุมัติแล้วและไม่ถูกบล็อก ทีละงานต่อระบบ บอร์ดไม่ merge เอง
- สถานะของการรัน (process จบอย่างไร) แยกจากสถานะ Ticket (งานเสร็จไหม): จบแล้วแต่ Ticket ยัง `in-progress` = หยุดกลางทาง รันอีกครั้งใช้ session และ worktree เดิม
- PR ที่ถูกขอแก้หรือชน รันต่อได้บน branch ของ PR เดิม (ticket 19) บอร์ดอ่านสถานะ merge จาก GitHub ผ่าน `gh` ของเจ้าของเพื่อปิด Ticket แต่ไม่เขียนอะไรกลับไป

## ผลที่ตามมา

- ระบบมี `repoPath` (path ในเครื่อง) ตั้งได้ทาง REST ของเจ้าของเท่านั้น ไม่มี MCP tool ใดตั้งได้
- OpenCode ต้องเชื่อมบอร์ดไว้แล้ว (`devboard connect opencode`)
- `runs/*.log` มีทุกอย่างที่ Agent อ่านและรัน อาจมีข้อมูลอ่อนไหว จึงอ่านได้เฉพาะเจ้าของเครื่อง (0600); ยังไม่มีการลบ log เก่าอัตโนมัติ
- worktree ของ Ticket ที่ PR merge แล้วถูกลบเอง (ticket 20, `src/core/cleanup.ts`): ลบเฉพาะ worktree ที่การรันใช้และอยู่ใต้ `.claude/worktrees/` เมื่อไม่มีไฟล์ที่ยังไม่ commit และ HEAD อยู่บน origin แล้ว (ไม่ใช้ `--force`) พร้อม branch ในเครื่องที่ปลายอยู่บน origin · ไม่ลบเมื่อไหร่ Activity บอกเหตุผลและ path ให้ลบเอง · ไฟล์ที่ git ignore (เช่น `.env`, `node_modules`) ใน worktree หายไปด้วย
- systemd unit ตั้ง `KillMode=process` เพื่อไม่ฆ่า Agent ตอน restart — เครื่อง Linux ที่ติดตั้งไว้แล้วต้องรัน `devboard setup` ใหม่

## หมายเหตุ 2026-12-18 (redesign 12)

- เจ้าของหยุดการรันได้ (`POST /api/tickets/:ref/run/stop`): บอร์ดส่ง SIGTERM ให้ process group ของ OpenCode (ตรวจ pid กับ session id ก่อน เหมือนตอนตามดู) แล้วบันทึกว่าจบ หมายเหตุ "เจ้าของหยุดการรัน" Ticket ยัง `in-progress` รันต่อได้ใน session เดิม
- หน้าเว็บอ่าน log ได้ผ่าน `GET /api/tickets/:ref/run/log` (ท้าย log 32 KB แปลงเป็นบรรทัดที่อ่านได้) ไฟล์ log ยังเป็น 0600 เหมือนเดิม
