# 06: PR ของ repo ที่อยู่เฉพาะเครื่องอื่นยังปิด Ticket เอง

**What to build:** ระบบที่ repo อยู่เฉพาะเครื่องที่สอง (เครื่อง server ไม่มี `repoPath`) ยังได้พฤติกรรมของ ticket 19 ครบ: ติ๊กรีวิวถูกตรวจกับ GitHub และ PR ที่ merge แล้วปิด Ticket เอง

**Blocked by:** 04 — กดรันให้ไปทำที่เครื่องอื่น

**Status:** done

- [x] `isOwnPr` ใน `src/core/pr-sync.ts` นับ `owner/repo` ที่เครื่องใดก็ตามประกาศไว้สำหรับระบบนั้น (`machine_repos`) เพิ่มจากลิงก์ repo และ origin ของ `repoPath`
- [x] เครื่องที่ถูกถอดไม่ถูกนับ
- [x] การถาม GitHub ยังใช้ `gh` ของเครื่อง server เท่านั้น; ถามไม่ได้ = ใช้คำของเจ้าของและบันทึก Activity ตามเดิม
- [x] รันแก้ PR (CHANGES_REQUESTED / DIRTY) บนเครื่องอื่นได้ ใช้ branch ของ PR เดิม แม้ Ticket เคยรันบนอีกเครื่อง (worktree ใหม่จาก branch ของ origin, session ใหม่) — ตามกฎเลือกเครื่องของ ticket 04
- [x] test ผ่าน HTTP ด้วย gh ปลอม: PR ของ repo ที่ประกาศจากเครื่องอื่นปิด Ticket, PR ของ repo อื่นไม่ปิด

## Comments

- 2026-12-17 — `isOwnPr` ใน `src/core/pr-sync.ts` นับ `owner/repo` ที่เครื่องที่ยังลงทะเบียนอยู่ประกาศไว้สำหรับระบบนั้น (`machines.machinesFor(code)` → เครื่องที่ถอดแล้วไม่ถูกนับ; `createPrSync` รับ `machines` เพิ่ม, ต่อใน `src/server.ts`) การถาม GitHub ยังเป็น `gh` ของเครื่อง server ที่เดียว และทางติ๊กของเจ้าของไม่เปลี่ยน. Tests: `test/pr-sync.test.ts` (กลุ่ม "a PR of a repo that only another machine holds": ปิดเมื่อ merge, repo อื่น / ประกาศให้ระบบอื่นไม่ปิด, เครื่องถูกถอดไม่ปิด, ติ๊กยังตรวจกับ GitHub และถามไม่ได้ = ใช้คำของเจ้าของ + Activity), `test/remote-run.test.ts` ("a PR with conflicts is repaired on a machine the Ticket never ran on": ตัวรันจริง, branch ของ PR มีแค่บน origin, session ใหม่).
  - รันแก้ PR บนเครื่องอื่น: กฎเลือกเครื่องของ 04 ครอบคลุมอยู่แล้ว แต่ test กับตัวรันจริงเจอว่า `checkJob` (`src/runner/jobs.ts`) ไม่รับ PR ที่ไม่มีลิงก์ (Agent รายงานแค่เลข PR ได้ และเครื่อง server รันได้) → แก้ให้รับลิงก์ว่างหรือ `http(s)://`
  - ไม่ได้ทำ: เครื่องที่ประกาศ repo แล้วไม่ได้ต่ออยู่ยังถูกนับ (คำประกาศอยู่จนกว่าจะถอดเครื่องหรือ `runner repo remove`) · ลิงก์ PR ที่มีช่องว่างยังถูกตัวรันปฏิเสธ
