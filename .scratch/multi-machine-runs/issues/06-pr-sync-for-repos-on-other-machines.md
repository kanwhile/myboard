# 06: PR ของ repo ที่อยู่เฉพาะเครื่องอื่นยังปิด Ticket เอง

**What to build:** ระบบที่ repo อยู่เฉพาะเครื่องที่สอง (เครื่อง server ไม่มี `repoPath`) ยังได้พฤติกรรมของ ticket 19 ครบ: ติ๊กรีวิวถูกตรวจกับ GitHub และ PR ที่ merge แล้วปิด Ticket เอง

**Blocked by:** 04 — กดรันให้ไปทำที่เครื่องอื่น

**Status:** ready-for-agent

- [ ] `isOwnPr` ใน `src/core/pr-sync.ts` นับ `owner/repo` ที่เครื่องใดก็ตามประกาศไว้สำหรับระบบนั้น (`machine_repos`) เพิ่มจากลิงก์ repo และ origin ของ `repoPath`
- [ ] เครื่องที่ถูกถอดไม่ถูกนับ
- [ ] การถาม GitHub ยังใช้ `gh` ของเครื่อง server เท่านั้น; ถามไม่ได้ = ใช้คำของเจ้าของและบันทึก Activity ตามเดิม
- [ ] รันแก้ PR (CHANGES_REQUESTED / DIRTY) บนเครื่องอื่นได้ ใช้ branch ของ PR เดิม แม้ Ticket เคยรันบนอีกเครื่อง (worktree ใหม่จาก branch ของ origin, session ใหม่) — ตามกฎเลือกเครื่องของ ticket 04
- [ ] test ผ่าน HTTP ด้วย gh ปลอม: PR ของ repo ที่ประกาศจากเครื่องอื่นปิด Ticket, PR ของ repo อื่นไม่ปิด

## Comments
