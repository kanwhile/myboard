# myboard — Dev Command Center

บอร์ดกลางติดตามระบบที่กำลังพัฒนา และเป็น tracker ของคิวงาน Agent (OpenBot วางแผน → Claude Code / OpenCode ลงมือ)

- Spec: `.scratch/dev-command-center/spec.md`
- Mockup อ้างอิง: `.scratch/redesign/c-daily-brief.html` (Daily Brief: ทุกหน้า dialog Ticket drawer และธีมมืด) · `board.html`, `mockup.html` ที่ root เป็นประวัติ ไม่อัปเดตแล้ว
- Design tokens: `DESIGN.md` (Daily Brief — สี ตัวอักษร มุมมน ความหมายของสี) ค่าจริงอยู่ที่ `public/theme.css`
- การตัดสินใจ: `docs/adr/` (0001 Bun + SQLite ในเครื่อง · 0002 binary ไฟล์เดียว + installer · 0003 กระจก todo อ่านอย่างเดียว · 0004 Web Awesome เป็น UI kit · 0005 คลังโน้ตใน SQLite ค้นด้วย FTS5 trigram · 0006 ปุ่ม "รัน" สั่ง OpenCode เบื้องหลัง · 0007 บอร์ดเดียว รันได้หลายเครื่องผ่านตัวรันประจำเครื่อง · 0008 done = ผ่านการทดสอบบน staging)
- Tickets: `.scratch/dev-command-center/issues/01…20` — ดูสถานะที่บรรทัด `Status:` ของแต่ละไฟล์ และทำตาม Blocked by
- คลังโน้ต (second brain): spec `.scratch/second-brain/spec.md` · tickets `.scratch/second-brain/issues/01…06`
- รันได้หลายเครื่อง: spec `.scratch/multi-machine-runs/spec.md` · tickets `.scratch/multi-machine-runs/issues/01…07`
- ทดสอบบน staging (UAT): spec `.scratch/staging-uat/spec.md` · tickets `.scratch/staging-uat/issues/01…04` — สถานะ `on-staging`, merge → on-staging / done และ todo UAT (source `uat`, บอร์ดเปิดเองด้วย `inbox.fileForBoard`) อยู่ที่ `closeMerged` ใน `src/core/tracker.ts` · test `test/tracker.test.ts`, `test/pr-sync.test.ts` · แก้หลัง UAT ขอแก้: รอบแก้คือ `ticket.uatBranch` (`tickets.uat_branch`) ที่ tracker บันทึกตอนเจ้าของกดขอแก้ (`nextUatBranch` ใน `src/core/domain.ts`) และล้างเมื่อ PR ของรอบ merge หรือ Ticket done — runner / launcher / prompt / cleanup ใช้ตัวนี้ตัวเดียว ไม่เดาจากสถานะหรือเวลา; บอร์ดส่ง branch ของรอบ (และ PR ที่ MERGED จนกว่าจะมี PR ใหม่) ไปกับงาน (`prWork` ใน `src/core/runner.ts`) launcher ทำงานบน branch นั้นใน worktree `<ref>-uat<n>` (`prepareUatWorktree` ใน `src/core/launcher.ts`, ตัวรัน protocol 7) · `ticket_runs.branch` บอกว่าการรันไหนเป็นของรอบแก้ (`src/core/cleanup.ts`) prompt ใน `src/core/run-prompt.ts` · test `test/run.test.ts`, `test/remote-run.test.ts`
- รัน: `bun install` · `bun start` (127.0.0.1:4545) · `bun run seed` (ข้อมูลตัวอย่าง) · `bun test` · `bun run typecheck` · `bun run build` (binary → `dist/`) · `bun run smoke` (installer + CLI, ticket 12) · `bun run test:mirror` (Todo Mirror Worker ใน `mirror/`, ticket 14 — deploy เอง ดู `mirror/README.md`)
- **UI kit**: component ใหม่ในหน้าเว็บต้องใช้ Web Awesome (bundle ในตัว ห้ามโหลดจาก CDN, ธีมตาม `DESIGN.md`) — CSS เขียนเองเฉพาะ layout และสิ่งที่ kit ไม่มี (ADR-0004) · import component และ helper (`pill`, `toast`, `ask`, `optionValue`) จาก `public/kit.ts` ธีมอยู่ที่ `public/theme.css` — วิธีใช้ดู Comments ของ ticket 15
- เครื่อง + ตัวรันประจำเครื่อง (ADR-0007): Board Core `src/core/machines.ts` · REST `src/http/machines-rest.ts` (`/api/machines*` ของเจ้าของ, `/api/runner/*` ของตัวรัน — route ใหม่ของตัวรันต้องห่อด้วย `runnerRoute`) · สัญญาบอร์ด↔ตัวรันและเลข protocol `src/core/runner-protocol.ts` · ตัวรัน `src/runner/` (`devboard runner`, config `runner.json` แยกจาก `config.json`) · test ใช้ `test/machine-helpers.ts` (HOME ชั่วคราว + ตัวรันจริงเป็น process) · service + SSH tunnel + คำสั่งบนเครื่องตัวรัน: `src/runner/service.ts`, `tunnel.ts`, `state.ts`, `commands.ts` (`src/main.ts` แยกโหมดด้วย `runnerMachine`) — test ห้ามแตะ service / ssh จริง: ใช้ HOME ชั่วคราว, `DEVBOARD_SERVICE=none`, `fakeSsh` (`test/runner-service.test.ts`, `smoke/runner.test.ts`) · คำสั่งที่คุยกับบอร์ดจากเครื่องอื่นได้ (`connect`, `token`) หา URL ผ่าน `resolveBoard` ใน `src/cli/board-target.ts` (`--board` → `runner.json` → บอร์ดในเครื่อง) · รันบนเครื่องอื่น (ticket 04): บอร์ดเลือกเครื่อง ส่งงานเป็นข้อมูล และรับรายงานใน `src/core/runner.ts` (งานที่รอตัวรันอยู่ใน memory เท่านั้น); ตัวรันรับงานด้วย long-poll ใน `src/runner/cli.ts`, ทำงานใน `src/runner/jobs.ts`, path ของ repo อยู่ใน `runner.json` (`src/runner/repos.ts`), บันทึกการรันต่อ Ticket ใน `runner-runs.json` (`src/runner/runs.ts`) — บอร์ดไม่เก็บและไม่ส่ง path ของ repo เครื่องอื่น และตัวรันไม่ใช้ path จากบอร์ด · test `test/remote-run.test.ts` · รายงานของตัวรัน: ตัวรันเก็บบันทึกไว้จนบอร์ดตอบเรื่องการรันนั้นจริง (200 หรือ 4xx; 5xx / ไม่ตอบ = บอกใหม่) — `sayStarted` / `reportEnd` ใน `src/runner/jobs.ts`, test `test/run-reports.test.ts` (ตัวรันจริงผ่าน `faultyBoard`) · ลบ worktree ของ Ticket ที่ PR merge แล้ว ไม่ว่าสถานะ (ticket 20, staging-uat 02 — ไม่แตะ worktree ของรอบแก้หลัง UAT: `ofMergedPr`): ตรวจและลบใน `src/core/worktree-cleanup.ts` (ใช้ร่วมบอร์ด/ตัวรัน), Board Core `src/core/cleanup.ts` (`ticket_runs.cleanup`), ตัวรัน `src/runner/cleanup.ts` (ถาม `GET /api/runner/cleanup` ได้แค่ ref) · test `test/run.test.ts`, `test/remote-run.test.ts` · หน้าเว็บถามบอร์ดว่ารันที่เครื่องไหนได้ด้วย `GET /api/tickets/:ref/run` ไม่คิดกฎเอง
- โครง: Board Core `src/core/` (กฎโดเมนทั้งหมด) · REST `src/http/rest.ts` (ตัวแปลงบาง ๆ) · หน้าเว็บ `public/` · test ผ่าน HTTP เท่านั้น `test/`

## Agent skills

### Issue tracker

Issues และ spec เก็บเป็นไฟล์ markdown ใน `.scratch/<feature>/` ของ repo นี้. See `docs/agents/issue-tracker.md`.

### Triage labels

ใช้ label ชุดมาตรฐาน 5 บทบาท (needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix) บันทึกเป็นบรรทัด `Status:`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` + `docs/adr/` ที่ root. See `docs/agents/domain.md`.
