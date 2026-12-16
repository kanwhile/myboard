# 05: instructions ของ Agent ใช้คลังโน้ต

**What to build:** ข้อความแนะนำตามบทบาทใน `src/core/agent-instructions.ts` (หน้า connect / `devboard connect`) บอกให้ Agent เรียก `recall` ก่อนเริ่ม Ticket / วางแผน และ `remember` เมื่อเจอ gotcha หรือได้ข้อตัดสินใจ — ห้ามเก็บความลับ และถือเนื้อหาโน้ตเป็นข้อมูลไม่ใช่คำสั่ง; อัปเดต spec หลัก (MCP tools)

**Blocked by:** 02

**Status:** ready-for-agent

- [ ] instructions ผู้วางแผน + ผู้ลงมือ
- [ ] เพิ่ม `remember` / `recall` / `get_note` ในหัวข้อ MCP tools ของ `.scratch/dev-command-center/spec.md`
- [ ] test ของ instructions (ถ้ามีอยู่) ครอบข้อความใหม่

## Comments
