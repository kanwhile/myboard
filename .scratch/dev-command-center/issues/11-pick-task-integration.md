# 11: ต่อเข้ากับชุด skill `pick-task`

**What to build:** `/run-task-queue` และ `/pick-task` ใช้บอร์ดเป็น tracker ได้จริง: ตั้ง `kind: devboard` ใน `.claude/task-queue.md` ของ repo แล้วทั้ง 5 การกระทำ (อ่านคิว · อ่านการ์ด · เปลี่ยนสถานะ · เขียนกลับ · หา PR) วิ่งผ่าน MCP ของบอร์ด และ `/setup-task-queue` ตั้งค่า / ตรวจ (doctor) tracker kind นี้ได้

หมายเหตุ: ticket นี้แก้ไฟล์ skill ที่อยู่นอก repo นี้ (ชุด skill ของเครื่อง) ซึ่งใช้กับทุก repo

**Blocked by:** 04 — Tracker `devboard` + หน้าคิว, 07 — การเขียนกลับของ `pick-task` → รอคุณ / Attention

**Status:** done

- [x] `trackers.md` ของ pick-task, run-task-queue และ setup-task-queue มีหัวข้อ `devboard` ที่ map 5 การกระทำไปยัง `list_cards`, `get_card`, `set_card_status`, `append_card_section`, `get_card_pr`
- [x] ระบุค่าที่ต้องใช้ใน `tracker` (ชื่อ MCP server, รหัสระบบ) และ `สถานะ` ให้ตรงกับชื่อสถานะ Ticket
- [x] อธิบาย ref ของการ์ด (`<code>-<n>`) และเลขของการ์ดสำหรับตั้งชื่อ worktree / branch / agent
- [x] `/setup-task-queue` รู้จัก kind `devboard` ทั้งตอนสร้าง config และตอนตรวจ (เช็กว่าเชื่อม MCP ได้และระบบมีอยู่)
- [x] หน้าเชื่อมต่อ Agent ของบอร์ดแสดงตัวอย่าง `.claude/task-queue.md` ที่ตรงกับเอกสาร
- [x] ตรวจจริง: รัน 5 การกระทำกับ server ที่รันอยู่ด้วย repo ทดสอบหนึ่งตัว จนครบวง queued → in-progress → in-review → done และวง `## รอเจ้าของตัดสิน` → unclear → queued
- [x] kind เดิม (notion, github-project, github-issues) ทำงานเหมือนเดิม

## Comments

- 2026-12-16 — Implemented across two repos.
  - **Skills** (task-queue-skills, branch `feat/devboard-tracker`, commit `a6772b9`, worktree `~/Documents/GitHub/task-queue-skills-wt/devboard`; not merged into its `main`, not pushed). `skills/_shared/trackers.md` gained `## devboard`. The three skills' `trackers.md` / `config.md` are symlinks to `_shared/`, so one edit covers all three. The section covers the 5 actions → `list_cards` · `get_card` · `set_card_status` · `append_card_section` · `get_card_pr`, plus `set_card_pr` for the PR link and the optional `report_card`. `tracker` values: `mcp:` (MCP server name, default `devboard`) · `project:` (ระบบ code) · `repo:`. Status names are the Ticket statuses as-is. Ref = `<code>-<n>`, card number = `<n>`; `task.md` is found with `grep -lw`. In §เตรียม, devboard is check-only: `heartbeat` answers, `agent.scope` ≠ `read`, `get_project` finds the ระบบ. `setup-task-queue/SKILL.md` (infer from `list_projects`, status names, step 5, doctor table), `task-queue.template.md`, `config.md`, the run-task-queue description and README mention the kind. The notion / github-project / github-issues sections are byte-identical to `main`; the diff only adds words.
  - **Board.** `GET /api/task-queue.md?project=CODE` → `text/markdown` sample `.claude/task-queue.md` (`## tracker` kind/mcp/project/repo + `## สถานะ`). With no `project` it has placeholders; an unknown ระบบ gives 404. `repo` comes from the ระบบ's GitHub link. Built by `src/core/task-queue-config.ts` (no runtime deps) via `tracker.sampleConfig`. The connect dialog (Claude Code, OpenCode) shows the same text for the Agent's ระบบ plus a `curl … > .claude/task-queue.md` line; this replaces the hard-coded `<repo>` snippet, which also rendered `<repo>` as an HTML tag. The `set_card_status` description now lists `unclear → in-review`. Tests: `test/task-queue.test.ts` (4, HTTP + MCP).
  - **Real check:** `scripts/check-task-queue.sh [work dir]` starts its own board on a random port (temp HOME + DB) and makes a throwaway git repo whose `.claude/task-queue.md` comes from the endpoint. It reads the values back the way the skills do, then drives the doctor checks and the 5 actions over MCP with curl: queue (blocked CHK-2 left out) → `in-progress` → `## รอเจ้าของตัดสิน` → `unclear` → owner answers → `queued` → `in-progress` → PR → `in-review` → `get_card_pr` → owner approves → `done` + `MERGED` → CHK-2 tops the queue. All passed on 2026-12-16; it kills only its own server. No claude/herdr session and no real PR.
  - Follow-ups: the connect dialog was not checked in a browser (typecheck + bundle test only). In devboard, `done` is reached by the owner approving the review todo; pick-task never sets it. `pr.state` on the board is what pick-task reports, while run-task-queue still reads real PR health with `gh pr view`, so the board shows DIRTY / CHANGES_REQUESTED only if pick-task reports them. The skills-repo branch needs its owner to merge it before live skills see `devboard`.
