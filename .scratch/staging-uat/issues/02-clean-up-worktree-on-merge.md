# 02: ลบ worktree ทันทีที่ PR merge

**What to build:** worktree ของ Ticket ถูกลบเมื่อ PR merge แล้ว แม้ Ticket ยังอยู่ที่ "ทดสอบบน staging" — ทั้งบนเครื่อง server และบนเครื่องที่มีตัวรัน เพราะ branch ที่ merge แล้วใช้ต่อไม่ได้ การแก้หลัง UAT เริ่ม branch ใหม่เสมอ

Spec: `../spec.md` (user stories 25–26)

**Blocked by:** 01 — PR merge แล้วไปทดสอบบน staging ก่อน done

**Status:** done

- [x] เงื่อนไขลบ worktree (Board Core cleanup) เปลี่ยนจาก "done และ PR MERGED" เป็น "PR MERGED" ไม่ว่าสถานะ — ยังไม่ลบระหว่างที่การรันของ Ticket นั้นทำงานอยู่
- [x] `GET /api/runner/cleanup` คืน ref ของ Ticket ที่ on-staging + PR merged ด้วย; ตรวจว่าสัญญาบอร์ด↔ตัวรันไม่เปลี่ยนรูป (ถ้าเปลี่ยนต้องขึ้นเลข protocol)
- [x] การลบด้วยมือของเจ้าของ (ที่ปฏิเสธเมื่อยังไม่ merge) ใช้เงื่อนไขเดียวกัน
- [x] test ผ่าน HTTP: `test/run.test.ts` (เครื่อง server), `test/remote-run.test.ts` (ตัวรันจริงเป็น process)

## Comments

- 2026-12-19 — `merged` in `src/core/cleanup.ts` is now `pr.state === "MERGED"` whatever the status (the server sweep and `dueOn` no longer filter `status = 'done'`); still nothing while any run of the Ticket is going. Which worktrees belong to the merged PR: after UAT ขอแก้ the Ticket is `in-progress` with the same PR still MERGED, so a run that started at/after the newest UAT `ขอแก้จากเจ้าของ` (`uatChangesOf(card).at`, the same cut `prWork` uses for `fresh`) is the fix round (`-uat<n>`) — `ofMergedPr` leaves its rows and worktree alone. Server: only rows started before the cut are cleaned (and never a worktree a fix-round row uses). Runner: it removes the worktree of its *latest* run of the Ticket (`record.last`), so `GET /api/runner/cleanup` names a ref only when that machine's latest run was the merged PR's; `POST /api/runner/cleanup/:ref` is 409 otherwise. Once the new PR is set (OPEN) nothing is due; when it merges, everything left is cleaned, fix round included.
  - The owner's manual path is the same check: there is no separate owner endpoint — the only refusal "ยังไม่ merge" is `reportFrom` (message now "ยังไม่มี PR ที่ merge แล้ว"), which uses `merged` / `ofMergedPr` like the rest.
  - `RUNNER_PROTOCOL` stays 6: request/response shapes are unchanged, and the board (not the runner) decides which refs are due, so a protocol-6 runner cannot be told to remove a fix round's worktree. Only the doc comment of the cleanup routes in `src/core/runner-protocol.ts` changed.
  - Known gap (not new): a runner knows only its latest worktree per Ticket, so if the merged PR's worktree on a machine was not yet removed when a fix round starts on that *same* machine, the old one is not removed by the board later — the owner removes it by hand (same as ticket 20 with several worktrees on one machine). On the server machine every row's worktree is cleaned.
  - Tests: `test/run.test.ts` ("removes it as soon as the PR is merged, while the Ticket waits on staging", "the new round's worktree is not cleaned up for the merged PR; it goes once the new PR is merged"), `test/remote-run.test.ts` (real runner on staging; raw machine: fix round not due, 409, then due after PR #8 merges).
- 2026-12-19 (review fix) — the condition is no longer "MERGED whatever the status": a Ticket reopened (done → queued) or moved back by hand from on-staging with its PR still MERGED had its new run's worktree removed. `merged` in `src/core/cleanup.ts` is now PR MERGED **and** (`on-staging` or `done` **or** a UAT fix round open — `ticket.uatBranch`). Which runs are the fix round's no longer comes from the time of the newest UAT ขอแก้ but from `ticket_runs.branch` (new column, recorded at start on the server and from the runner's `started` report): a run on `uatBranch` is the round's, any other the merged PR's — so a round that went unclear → queued or quota-stopped keeps its worktree. Rows from before the column have branch '' and count as the merged PR's. Contract of the cleanup routes unchanged. Tests: `test/run.test.ts` ("a Ticket reopened after done … / moved by hand from staging back to in progress … keeps the worktree of its new run", "the fix round outlives a question"), `test/remote-run.test.ts` ("a fix round queued again after a question is still the fix round").
