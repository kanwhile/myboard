# 06: export โน้ตเป็น markdown

**What to build:** `GET /api/notes/export` คืนไฟล์บีบอัดของ markdown หนึ่งไฟล์ต่อโน้ต แยกโฟลเดอร์ตามชนิด มี front matter (kind, project, ticket, tags, visibility, author, เวลา) + ปุ่มในหน้า `#/notes` — ไม่มี import (spec Out of Scope)

**Blocked by:** 01

**Status:** done

- [x] endpoint export (รวม archived, ระบุใน front matter)
- [x] ชื่อไฟล์ปลอดภัย ไม่ชนกัน
- [x] ปุ่มในหน้าโน้ต
- [x] test: ครบทุกโน้ต + front matter ถูก

## Comments

- 2026-12-16 — Implemented. `GET /api/notes/export` (owner-only REST behind the same loopback guard as every `/api` route; Agents get nothing new, no MCP tool) answers `application/gzip` with `content-disposition: attachment; filename="notes-YYYY-MM-DD.tar.gz"` (local date) and `cache-control: no-store`. The archive is a tar.gz made with Bun's built-in `Bun.Archive`, so there is **no new dependency**. Core `src/core/notes-export.ts` lists every note with `notes.list({ archived: true }, "owner")` (archived and `owner-only` included) and writes `notes/<kind>/<id>-<slug>.md`. **File names:** the note id comes first, so names never collide. The slug is the NFC title with whitespace, `.`, `/ \ < > : " | ? *` and control characters turned into `-`, trimmed, and capped at 80 characters. Thai is kept. A title with nothing left becomes `<id>.md`, and `..` cannot appear. **Front matter:** `id, title, kind, project, ticket, tags, visibility, author, pinned, reviewed, archived, source, created, updated`, one line each, with every value written as JSON (valid YAML, so colons, quotes and `---` in a title stay intact). An unarchived note has `archived: null`. The body follows as `# title` plus the markdown body. **Page:** an "export" button (`<wa-button appearance="plain" href="/api/notes/export" download>` with a new bundled `download` icon in `kit.ts`) sits beside "จดโน้ต" in the `#/notes` feed-bar (`.notes-actions` in `app.css`). Tests: `test/notes-export.test.ts`, 3 tests through HTTP that unpack the archive with `Bun.Archive`. They check that every note is there (archived too), the kind folders, the exact front matter and body, safe and unique names (path traversal, reserved characters, duplicate titles, a 150-character title, an all-slash title) and an empty board (`bun test`: 249 pass; `bun run typecheck` clean). Checked in a real browser against a seeded temp DB: the button renders beside จดโน้ต with `href` and `download` on the inner link, a page fetch returns 200 with the file name, and the system `tar -xzf` unpacks it.
