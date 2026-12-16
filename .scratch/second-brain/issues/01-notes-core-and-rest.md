# 01: คลังโน้ต — Core + REST + ค้นหา

**What to build:** ตาราง `notes` + `notes_fts` (FTS5 trigram, ADR-0005) และ Board Core `src/core/notes.ts` ที่ถือกฎทั้งหมด: ชนิด 5 แบบ, ผูกระบบ/Ticket, tag, markdown, ปักหมุด, archive, visibility (ชนิด general เริ่ม `owner-only`), reviewed_at (เจ้าของสร้าง = ตรวจแล้ว), เตือนเนื้อหาที่ดูเหมือนความลับ; REST ตาม spec หัวข้อ Implementation Decisions (ยกเว้น from-* / to-* / export)

**Blocked by:** —

**Status:** ready-for-agent

- [ ] migration ต่อท้าย `src/db.ts` (ตาราง + FTS5 trigram + trigger ซิงก์)
- [ ] `GET/POST /api/notes`, `GET/PATCH /api/notes/:id`, `POST /api/notes/:id/review`
- [ ] ค้น: ≥ 3 ตัวอักษร FTS5 + bm25, สั้นกว่าใช้ LIKE; คะแนนเพิ่มเมื่อปักหมุด / ผูกระบบที่ถาม; ไม่รวม archived เว้นแต่ขอ
- [ ] กรอง kind · project · tag · author · unreviewed · archived
- [ ] ตอบ `warnings` เมื่อเนื้อหาดูเหมือน key / token / รหัสผ่าน (ไม่บล็อก)
- [ ] SSE `note.created` / `note.updated`
- [ ] test (`test/notes.test.ts`): CRUD, ค้นไทย substring + คำสั้น, ตัวกรอง, ค่าเริ่มต้น visibility, คำเตือนความลับ

## Comments
