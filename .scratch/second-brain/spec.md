Status: ready-for-agent

# Spec: คลังโน้ต — ให้บอร์ดเป็น second brain ของเจ้าของและ Agent

> Tracker: local markdown (`.scratch/`) · triage: `ready-for-agent`
> ต่อยอดจาก `.scratch/dev-command-center/spec.md` · การตัดสินใจหลัก: ADR-0005 · คำ: `GLOSSARY.md` หัวข้อ "คลังความรู้"

## Problem Statement

ความรู้ที่ได้ระหว่างพัฒนาหลายระบบกระจายและหายง่าย: เหตุผลที่เลือก X แทน Y อยู่ในคำตอบ todo หรือแชต OpenBot, บทเรียนจากบั๊กอยู่ใน PR ที่ปิดไปแล้ว, ไอเดียที่ยังไม่เป็นระบบไม่มีที่จด, ลิงก์เอกสารอยู่ใน bookmark — และ Agent ทุกตัวเริ่ม session ใหม่โดยไม่รู้สิ่งที่ Agent ตัวก่อนหรือเจ้าของเคยเรียนรู้ จึงพลาดซ้ำเรื่องเดิม

บอร์ดมีไทม์ไลน์ ประวัติ todo และ Activity อยู่แล้ว แต่ทั้งหมดผูกกับงาน ไม่ใช่ความรู้ที่ค้นข้ามระบบได้

## Solution

**คลังโน้ต** ในบอร์ด: โน้ตหนึ่งชิ้นมีชนิด (การตัดสินใจ · บทเรียน · ไอเดีย · อ้างอิง · ทั่วไป) ผูกระบบหรือ Ticket ได้ ค้นด้วย full-text ที่รองรับภาษาไทย

- **เจ้าของ** จดเร็วจากทุกหน้า ค้น กรอง ปักหมุด และยกเรื่องที่มีอยู่แล้ว (คำตอบ todo ตัดสินใจ, บันทึกไทม์ไลน์) ขึ้นเป็นโน้ต
- **Agent** เรียก MCP `recall` ก่อนเริ่มงานเพื่อดึงความรู้ที่เกี่ยวข้อง และ `remember` เมื่อเจอ gotcha หรือได้ข้อตัดสินใจ
- **ไอเดีย** แปลงเป็นระบบใหม่ หรือส่งให้ OpenBot วางแผนต่อ
- **ความเป็นส่วนตัว**: โน้ต `owner-only` ไม่ถึง Agent; โน้ตไม่ออกนอกเครื่อง

## User Stories

### จดและจัดการ
1. As a เจ้าของงาน, I want จดโน้ตเร็วจากทุกหน้าด้วยคีย์ลัด (ชื่อ + เนื้อหา, ชนิดและระบบเดาจากหน้าที่อยู่), so that ไม่เสียจังหวะงาน
2. As a เจ้าของงาน, I want เลือกชนิดโน้ต: การตัดสินใจ · บทเรียน · ไอเดีย · อ้างอิง · ทั่วไป, so that กรองและค้นตามประเภทได้
3. As a เจ้าของงาน, I want ผูกโน้ตกับระบบหรือ Ticket หรือไม่ผูก, so that แยกความรู้เฉพาะระบบกับความรู้ข้ามระบบ
4. As a เจ้าของงาน, I want ใส่ tag และเขียนเนื้อหาเป็น markdown (มีลิงก์ได้), so that จัดกลุ่มและอ่านง่าย
5. As a เจ้าของงาน, I want แก้ ปักหมุด เก็บถาวร (archive) และลบโน้ตได้, so that คลังไม่รก
6. As a เจ้าของงาน, I want กำหนดการมองเห็น `agents` / `owner-only` ต่อโน้ต (โน้ตที่ฉันเขียนชนิดทั่วไปเริ่มที่ `owner-only`; โน้ตที่ Agent เขียนเป็น `agents` เสมอเพื่อให้ Agent อ่านกลับได้), so that เรื่องส่วนตัวไม่เข้า context ของ Agent
7. As a เจ้าของงาน, I want บอร์ดเตือนเมื่อเนื้อหาโน้ตดูเหมือน key / token / รหัสผ่าน, so that ไม่เผลอเก็บความลับ (บอร์ดไม่รับความลับ)

### ค้นคืน
8. As a เจ้าของงาน, I want ค้นโน้ตด้วยคำไทยหรืออังกฤษบางส่วนของคำ, so that หาเจอแม้จำคำเต็มไม่ได้
9. As a เจ้าของงาน, I want กรองตามชนิด ระบบ tag ผู้เขียน และ "ยังไม่ตรวจ", so that โฟกัสกลุ่มที่สนใจ
10. As a เจ้าของงาน, I want แท็บ "โน้ต" ในหน้าระบบ (ปักหมุดอยู่บน), so that เห็นความรู้ของระบบนั้นในที่เดียว
11. As a เจ้าของงาน, I want หน้า `#/notes` รวมโน้ตทั้งหมด, so that ใช้เป็นคลังความรู้หลัก

### Agent
12. As an Agent, I want เรียก `remember(kind, title, body, project?, ticket?, tags?)`, so that ความรู้ที่ได้ไม่หายเมื่อ session จบ
13. As an Agent, I want เรียก `recall(query, project?, kind?, limit?)` แล้วได้ผลย่อ (id ชื่อ ชนิด ระบบ ข้อความสั้น), so that ดึงเฉพาะที่เกี่ยวข้องโดยไม่เปลือง context
14. As an Agent, I want เรียก `get_note(id)` อ่านเนื้อหาเต็ม, so that ใช้รายละเอียดเมื่อต้องการ
15. As an Agent, I want `get_project` คืนโน้ตปักหมุดของระบบมาด้วย, so that ได้บริบทสำคัญตั้งแต่เริ่มงาน
16. As a เจ้าของงาน, I want โน้ตที่ Agent เขียนใช้ได้ทันทีแต่ติดป้าย "ยังไม่ตรวจ" จนฉันกดตรวจ (แก้หรือลบได้), so that ความรู้ไหลเร็วแต่ฉันยังคุมคุณภาพ
17. As a เจ้าของงาน, I want Agent ไม่เห็นโน้ต `owner-only` ไม่ว่าทางไหน, so that ไว้ใจได้ว่าเรื่องส่วนตัวไม่หลุด
18. As a เจ้าของงาน, I want token อ่านอย่างเดียวเรียก `recall` ได้แต่ `remember` ไม่ได้, so that สิทธิ์สอดคล้องกับของเดิม
19. As a เจ้าของงาน, I want instructions แนะนำของ Agent (หน้า connect) บอกให้ `recall` ก่อนเริ่ม Ticket และ `remember` เมื่อเจอ gotcha หรือได้ข้อตัดสินใจ, so that Agent ใช้คลังโดยไม่ต้องสั่งทุกครั้ง

### เชื่อมกับของเดิม
20. As a เจ้าของงาน, I want ปุ่ม "เก็บเป็นโน้ต" บน todo ตัดสินใจที่ตอบแล้ว (เติมชื่อ ตัวเลือก คำตอบ ระบบ Ticket ให้), so that การตัดสินใจไม่จมในประวัติ todo
21. As a เจ้าของงาน, I want ยกบันทึกไทม์ไลน์ที่ฉันจดขึ้นเป็นโน้ต, so that บันทึกสำคัญค้นได้ข้ามระบบ
22. As a เจ้าของงาน, I want แปลงโน้ตไอเดียเป็นระบบใหม่ (เฟส Idea/Scoping) โดยโน้ตลิงก์ไปที่ระบบนั้น, so that ไอเดียโตเป็นงานได้
23. As a เจ้าของงาน, I want ส่งโน้ตไอเดียให้ OpenBot วางแผน (ปลุกผ่านช่องทางเดิม), so that ได้แผน Draft กลับมาให้ตรวจ
24. As a เจ้าของงาน, I want Activity บันทึกเมื่อมีโน้ตใหม่จาก Agent และหน้าจออัปเดตสด (SSE), so that เห็นความรู้ใหม่ทันที

### สำรอง
25. As a เจ้าของงาน, I want export โน้ตทั้งหมดเป็นไฟล์ markdown (โฟลเดอร์ละชนิด, front matter มี kind ระบบ tag visibility), so that มีสำเนาที่อ่านได้ด้วยเครื่องมืออื่น

## Implementation Decisions

- **ข้อมูล** (migration ต่อท้าย `src/db.ts`): ตาราง `notes` — id, kind, title, body, tags (JSON), project_code?, ticket_ref?, author (`owner` | agent id), visibility, pinned, reviewed_at, archived_at, source (เช่น `request:<id>` / `activity:<id>`), created_at, updated_at; virtual table `notes_fts` (FTS5, `tokenize='trigram'`, ช่อง title + body + tags) ซิงก์ด้วย trigger
- **ค้นหา**: คำค้น ≥ 3 ตัวอักษรใช้ FTS5 (`bm25`, MATCH ครั้งเดียวต่อการค้นผ่าน join), สั้นกว่าใช้ `LIKE`; คะแนนเพิ่มเมื่อปักหมุดหรือผูกระบบที่ถามถึง; คำค้นที่มีแต่คำ < 3 ตัวอักษรไม่มีคะแนน bm25 จึงเรียงตามตัวคูณปักหมุด / ระบบที่ถามถึง แล้วตามวันที่แก้ล่าสุด; ไม่รวม archived เว้นแต่ขอ
- **Board Core** `src/core/notes.ts` (+ `note-domain.ts` สำหรับ validation) ถือกฎทั้งหมด: visibility (Agent ไม่เคยเห็น `owner-only` — กรองที่ Core ไม่ใช่ที่ตัวแปลง), ค่าเริ่มต้นของ visibility ตามชนิด, reviewed_at = now เมื่อเจ้าของสร้าง / null เมื่อ Agent สร้าง, ตรวจรูปแบบความลับ (เตือน ไม่บล็อก), Activity
- **REST** `src/http/notes-rest.ts`: `GET /api/notes?q=&kind=&project=&tag=&author=&unreviewed=&archived=`, `GET /api/notes/:id`, `POST /api/notes`, `PATCH /api/notes/:id`, `DELETE /api/notes/:id` (ลบถาวร เฉพาะเจ้าของ), `POST /api/notes/:id/review`, `GET /api/notes/sources` (ที่มา `request:<id>` / `activity:<id>` → id โน้ต ให้หน้าเว็บแสดง "ดูโน้ต"), `POST /api/notes/from-request/:id`, `POST /api/notes/from-activity/:id`, `POST /api/notes/:id/to-project`, `POST /api/notes/:id/to-plan`, `GET /api/notes/export` (zip หรือ tar ของ markdown)
- **MCP** `src/http/mcp-notes.ts`: `remember`, `recall`, `get_note`; schema `additionalProperties: false`; `get_project` เพิ่ม `pinnedNotes`; เนื้อหาโน้ตที่ Agent เขียนถือเป็นข้อมูลไม่น่าเชื่อถือ (เหมือนกฎเดิม)
- **SSE**: `note.created`, `note.updated`, `note.deleted`
- **หน้าเว็บ** `public/notes.ts` ใช้ Web Awesome (ADR-0004): `#/notes`, แท็บโน้ตในหน้าระบบ, ช่องจดเร็ว (dialog + คีย์ลัด), ปุ่ม "เก็บเป็นโน้ต" ในหน้ารอคุณและไทม์ไลน์
- **กระจก todo** ไม่เปลี่ยน — ไม่ส่งโน้ต

## Testing Decisions

- seam เดิม: HTTP API ของบอร์ดกับ SQLite ชั่วคราว (`test/notes.test.ts`)
- กลุ่ม test:
  - สร้าง / แก้ / archive / ปักหมุด ผ่าน REST และ `remember`
  - ค้นไทย substring (≥ 3 ตัว) และคำสั้น (< 3 ตัว) · กรองชนิด ระบบ tag · archived ไม่ขึ้น
  - **Agent ไม่เห็น `owner-only`** ทั้งใน `recall`, `get_note` (404) และ `pinnedNotes` ของ `get_project`
  - ชนิดทั่วไปเริ่มที่ `owner-only` · โน้ต Agent ยังไม่ตรวจ → review แล้วหายจากตัวกรอง
  - token อ่านอย่างเดียว: `recall` ได้, `remember` ถูกปฏิเสธ · token ถูก revoke → ปฏิเสธ
  - เตือนเนื้อหาที่ดูเหมือนความลับ
  - from-request ใช้ได้เฉพาะ todo ตัดสินใจที่ปิดแล้ว · from-activity เฉพาะบันทึกของเจ้าของ · to-project สร้างระบบเฟส Idea · to-plan สร้างเหตุการณ์ปลุก OpenBot
  - Activity + SSE เมื่อ Agent สร้างโน้ต
  - export มีครบทุกโน้ตพร้อม front matter
  - snapshot ของกระจกไม่มีโน้ต

## Out of Scope

- ค้นตามความหมาย / embeddings (ต้อง ADR ใหม่)
- import โน้ต, sync ระหว่างเครื่อง, แก้โน้ตจากไฟล์ (Obsidian)
- ไฟล์แนบ / รูปภาพในโน้ต
- ลิงก์ระหว่างโน้ตแบบ `[[wiki]]` และกราฟความสัมพันธ์
- ดึงโน้ตอัตโนมัติจาก PR / commit / แชต
- ส่งโน้ตออกนอกเครื่อง (กระจกหรือที่อื่น)
