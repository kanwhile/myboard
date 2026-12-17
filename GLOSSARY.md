# Dev Command Center

บอร์ดกลางในเครื่องของเจ้าของ ติดตามระบบที่กำลังพัฒนา และเป็น tracker ของคิวงานที่ Agent วางแผนและลงมือทำ (รายละเอียดฟิลด์: `.scratch/dev-command-center/spec.md` หัวข้อ "ภาษาโดเมน")

## Language

### งาน

**ระบบ (Project)**:
งานพัฒนาหนึ่งชิ้นที่ติดตามบนบอร์ด มีรหัส `code` ไม่ซ้ำ (เช่น `INV-POS`) เฟส และสุขภาพงาน
_Avoid_: โปรเจกต์ (ในหน้าเว็บ), app

**เฟส (Phase)**:
ช่วงชีวิตของระบบ: Idea/Scoping · Design/Architecture · In Development · Testing/UAT · Deployed/Live · Maintenance/On Hold
_Avoid_: stage, milestone (Milestones ในหน้าระบบคือรายการเฟส)

**สุขภาพงาน (Health)**:
On Track · At Risk · Blocked
_Avoid_: status (ใช้กับ Ticket และ Agent)

**Ticket**:
งานย่อยของระบบ มี `ref` = `<code>-<n>` ที่ไม่เปลี่ยนตลอดชีวิต
_Avoid_: card (คำของ `trackers.md`; บนบอร์ดเรียก Ticket), task

**ขั้นตอน pick-task (Pick step)**:
ขั้นที่ `/pick-task` ทำ Ticket อยู่: worktree → TDD → แก้โค้ด → verify → เปิด PR → self-review → CI

**การรัน (Run)**:
OpenCode หนึ่งรอบที่บอร์ดเปิดให้ทำ Ticket เมื่อเจ้าของกด "รัน" (ADR-0006); สถานะของมันบอกแค่ว่า process ยังทำงานหรือจบแล้ว ไม่ได้บอกว่างานเสร็จ
_Avoid_: job, หยิบ (หยิบ = ย้ายเป็นกำลังทำแล้วเจ้าของไปรันเอง)

**แผน (Plan)**:
ชุด Ticket draft ที่ Agent ผู้วางแผนส่งให้เจ้าของตรวจ อนุมัติเข้าคิว หรือส่งกลับให้แก้

**Attention**:
ระบบที่ต้องโฟกัส: สุขภาพงานไม่ใช่ On Track นิ่งเกิน 7 วัน มี todo ที่ blocking หรือมี Ticket ที่หยุดเพราะโควตา

### เจ้าของกับ Agent

**เจ้าของ (Owner)**:
คนที่ใช้บอร์ด ตรวจแผน ตอบ todo และอนุมัติการรีวิว PR — คนเดียวที่ปิด Ticket เป็น done ได้
_Avoid_: user, admin

**Agent**:
โปรแกรม AI ที่เชื่อมกับบอร์ดด้วย token ของตัวเอง มีบทบาทวางแผนหรือลงมือทำ
_Avoid_: bot, worker

**Agent Desk (desk)**:
ส่วนของ Board Core ที่ดูแล Agent: การเชื่อมต่อ token สิทธิ์ heartbeat และ Activity
_Avoid_: agent registry, agent manager

**Activity**:
บรรทัดบันทึกว่าใคร (Agent / เจ้าของ / git) ทำอะไรกับระบบไหน เมื่อไร
_Avoid_: log, history (history คือการเปลี่ยนสถานะของ Ticket หนึ่งใบ)

**Todo (รอคุณ)**:
เรื่องที่ Agent ฝากให้เจ้าของทำ (secret · login · decision · approve · manual) หรือที่เจ้าของจดเอง; ถ้า blocking แปลว่า Agent รออยู่
_Avoid_: request (ใช้เฉพาะในโค้ดและ API), task

**ช่องทางปลุก (Dispatch)**:
คำสั่งที่บอร์ดรันเพื่อปลุก Agent เมื่อ todo ที่ block มันหมดแล้ว หรือเมื่อแผนถูกส่งกลับ
_Avoid_: webhook, callback

**เครื่อง (Machine)**:
คอมพิวเตอร์ที่ลงทะเบียนกับบอร์ดด้วย token ของตัวเองเพื่อรับการรัน; เครื่องที่รันบอร์ดคือเครื่อง server และเป็นเครื่องหนึ่งโดยปริยาย (ADR-0007)
_Avoid_: node, host (host คือชื่อเครื่องที่ Agent อยู่), worker

**ตัวรันประจำเครื่อง (Machine runner)**:
`devboard runner` บนเครื่องที่ไม่ใช่ server ต่อออกมาหาบอร์ดเพื่อรับการรัน เปิด OpenCode ใน repo ของเครื่องนั้น แล้วรายงานผล (ADR-0007)
_Avoid_: agent (ตัวรันไม่ใช่ AI), sync, บอร์ดลูก

**ขาดการติดต่อ (Lost)**:
สถานะ `lost` ของการรันบนเครื่องอื่นที่ยังไม่จบแต่เครื่องนั้นไม่ได้ต่ออยู่ — ไม่ถือว่าจบ และระบบนั้นยังนับว่ามีงานรันอยู่ จนตัวรันกลับมารายงานหรือเจ้าของถอดเครื่อง (ADR-0007)
_Avoid_: จบ, ล้มเหลว, timeout

### คลังความรู้

**โน้ต (Note)**:
ความรู้หนึ่งชิ้นที่เจ้าของหรือ Agent เก็บไว้ค้นคืนภายหลัง ชนิด: การตัดสินใจ (decision) · บทเรียน (lesson) · ไอเดีย (idea) · อ้างอิง (reference) · ทั่วไป (general); ผูกระบบหรือ Ticket ได้ ไม่ผูก = ความรู้ข้ามระบบ
_Avoid_: memory, wiki, log (log ใช้กับ Activity)

**คลังโน้ต (Notes)**:
ที่รวมโน้ตทั้งหมดของบอร์ด — second brain ของเจ้าของและ Agent (ADR-0005)
_Avoid_: knowledge base, brain

**การมองเห็น (Visibility)**:
โน้ต `agents` = Agent ค้นได้ · `owner-only` = เห็นเฉพาะเจ้าของในหน้าเว็บ; โน้ตที่เจ้าของเขียนชนิดทั่วไปเริ่มที่ `owner-only` ชนิดอื่นเริ่มที่ `agents` ส่วนโน้ตที่ Agent เขียนเป็น `agents` เสมอ (Agent อ่านสิ่งที่ตัวเองจดกลับได้)
_Avoid_: private / public

**เก็บถาวร (Archive)**:
เอาโน้ตออกจากรายการและผลค้น (ทั้งของเจ้าของและ Agent) โดยยังไม่ลบ เลิกเก็บถาวรได้ ต่างจากลบซึ่งหายถาวร
_Avoid_: เก็บเข้าคลัง (ชนกับ "คลังโน้ต")

**ยังไม่ตรวจ (Unreviewed)**:
โน้ตที่ Agent เขียนและเจ้าของยังไม่ได้กดตรวจ — ใช้ได้แล้วแต่ติดป้าย
_Avoid_: draft (ใช้กับ Ticket ในแผน)

### ส่วนของระบบ

**Board Core**:
แกนเดียวที่ถือกฎโดเมนทั้งหมด; REST, MCP และหน้าเว็บเป็นตัวแปลงบาง ๆ รอบมัน

**กระจก todo (Todo Mirror)**:
หน้าอ่านอย่างเดียวนอกเครื่องที่แสดง todo ที่ยังเปิด บอร์ดส่งข้อมูลออกไปทางเดียว (ADR-0003)
_Avoid_: remote board, sync
