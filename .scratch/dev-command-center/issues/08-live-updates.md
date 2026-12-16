# 08: อัปเดตสด (SSE)

**What to build:** เมื่อ Agent เรียก tool ใด ๆ (heartbeat, log_progress, เปลี่ยนสถานะ Ticket, ฝาก todo, ส่งแผน) หน้าเว็บที่เปิดอยู่อัปเดตทันทีโดยไม่ต้อง refresh และขึ้น toast สำหรับเหตุการณ์สำคัญ (todo ใหม่ แผนใหม่ PR เปิด)

**Blocked by:** 03 — Agent + MCP endpoint + Activity

**Status:** done

- [x] server ส่งเหตุการณ์ผ่าน SSE ทุกครั้งที่ข้อมูลเปลี่ยน
- [x] หน้าเว็บ re-render ส่วนที่เกี่ยวข้องโดยไม่ทำให้ช่องที่กำลังพิมพ์ หน้าต่างที่เปิด หรือการลากหาย
- [x] toast สำหรับ todo ใหม่ แผนใหม่ และ PR เปิด
- [x] เชื่อมต่อใหม่อัตโนมัติเมื่อ server restart
- [x] test ครอบ: เรียก MCP แล้ว client SSE ได้รับเหตุการณ์ที่ถูกต้อง

## Comments

- 2026-12-16 — Implemented. Board Core has one change feed (`src/core/changes.ts`, exposed as `board.changes`). Every write publishes one event: `project.created` / `project.updated`, `ticket.created` / `ticket.updated` (each also re-pushes the ระบบ for its progress), `agent.changed` (connect, rotate, heartbeat, update count) / `agent.removed`, and `activity.added`. `GET /api/events` (`src/http/events.ts`) streams them as SSE: the first frame is `event: ready` with `retry: 2000` and a boot id; then `event: change`, `id: <seq>`, and `data` = `{ type, project, data, toast?, seq, at }`; a `: ping` comment every 20 s. Stopping the server ends every stream. The page (`public/live.ts`) opens one EventSource and applies each change to its state. Changes for the open ระบบ page refetch that page once (debounced). After a reconnect (`ready` again), the page refetches everything. A header dot shows สด / กำลังเชื่อมต่อใหม่. A render guard holds live re-renders while focus is in a field in the main view or the Ticket dialog, or while a drag runs, and renders once the owner finishes. The add-ระบบ and connect dialogs sit outside the main view, so re-renders never touch them. The Agents page drops its 15 s poll, and the connect step 3 drops its 2 s poll: the first heartbeat arrives live. A 60 s refresh stays only for time-based state (ออฟไลน์ after 15 min, "n นาทีที่แล้ว"). Tests: `test/live.test.ts` (MCP `log_progress` / `heartbeat` / `set_health`, Agent lifecycle, owner REST, Tickets, failed calls push nothing, increasing ids, `ready` + `retry`, restart ends streams and a new connection works). Run `bun test`. To watch the stream, run `curl -N http://127.0.0.1:4545/api/events`.
  - **Seam for other tickets.** Right after a write succeeds in Board Core, add one line: `board.changes.publish({ type: "todo.created", project: code, data: todo, toast: "🙋 … ฝาก todo: …" })`. Name the type `<thing>.<verb>`. The page shows `toast` as a toast without extra code. To re-render a new view, handle the type in `connectLive({ change })` in `public/app.ts`. Changes that carry the open ระบบ's `project` already refetch the ระบบ page.
  - **Not met here: toast for todo ใหม่ / แผนใหม่ / PR เปิด.** The toast path works end to end (`toast` on any event), but todo (06), plans (05) and PR state (04) do not exist yet. Each of those tickets must set `toast` when it publishes `todo.created`, `plan.submitted` and `pr.opened`.
  - Follow-ups: I checked the browser side by bundling it and running the page against a live server, but did not click through it in a browser (render guard, toast, reconnect). The live dot is plain HTML and CSS. Move it to Web Awesome with ticket 15 (ADR-0004). Changes made while a page is disconnected are not replayed by `Last-Event-ID`; the page refetches on reconnect instead.
- 2026-12-16 — Code review fixes. Ticked the toast criterion: todo (06), plan (05) and PR (04/07) events publish with `toast`, which the page shows.
