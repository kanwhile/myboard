# 17: แนบไฟล์ .md และ .html กับ Ticket

**What to build:** นอกจากรูป ฉันแนบไฟล์ .md และ .html กับ Ticket ได้ (วาง / ลาก / เลือกไฟล์) ไฟล์ขึ้นในแถว "ไฟล์แนบ" — .md กดแล้วเปิดอ่านแบบ render, .html กดแล้วเห็นพรีวิวที่ไม่รัน script พร้อมปุ่มดาวน์โหลด Agent อ่านเนื้อไฟล์เป็นข้อความผ่าน MCP และแนบไฟล์เองได้

**Blocked by:** 16 — รายละเอียด Ticket แบบ markdown + รูปแนบ

**Status:** done

- [x] รับ `.md` / `.markdown` (`text/markdown`) และ `.html` / `.htm` (`text/html`) — ชนิดตามนามสกุล เนื้อไฟล์ต้องเป็น UTF-8 ไม่มี NUL; รูปยังตรวจจากเนื้อไฟล์; ไม่เกิน 10 MB ทุกชนิด
- [x] HTML ที่แนบห้ามรันบน origin ของบอร์ดเด็ดขาด: `GET /api/attachments/:id` ของ md / html ส่งเป็น `text/plain` + `content-disposition: attachment` + `CSP: sandbox` + `nosniff`
- [x] อัปโหลดรับ content-type `image/*`, `text/markdown`, `text/html` เท่านั้น (ทุกตัวต้อง preflight ข้ามไซต์; ไม่รับ `text/plain` เพราะเป็น simple type) — หน้าเว็บตั้งชนิดตามนามสกุลเอง
- [x] MCP: `get_card_attachment` คืน text content สำหรับ md / html (รูปคืน image เหมือนเดิม); `attach_card_image` เปลี่ยนเป็น `attach_card_file(ref, filename, data | text)` (ต้องมีสิทธิ์ write)
- [x] หน้าเว็บ: แถว "ไฟล์แนบ" — md / html เป็น chip; .md เปิด dialog render ด้วยตัว render ที่ปลอดภัย; .html เปิด dialog `<iframe sandbox>` (ไม่มี allow-scripts / allow-same-origin) + ปุ่มดาวน์โหลด; ลิงก์ `[x.md](/api/attachments/<id>)` ในรายละเอียดเปิดตัวดูเดียวกัน; ตัวเลือกไฟล์รับ .md / .html
- [x] test ผ่าน HTTP (REST + MCP); ตรวจในเบราว์เซอร์ว่า `<script>` ใน HTML ที่แนบไม่รัน

## Comments

- 2026-12-16 — Implemented. **Core** (`src/core/attachments.ts`): an image is still recognised by its bytes, which are checked first, so a PNG named `.html` is stored as `image/png`. Otherwise the type comes from the extension (`md` / `markdown` → `text/markdown`, `html` / `htm` → `text/html`). Without an extension it comes from the declared content-type and the name becomes `file.<ext>`; this goes slightly beyond the spec, so that a paste without a name still works. The content must be strict UTF-8 without NUL, and the limit is 10 MB for every type. Activity says แนบรูป / แนบไฟล์ (`attachmentNoun`). **REST**:
  - Upload accepts only `image/*`, `text/markdown` and `text/html`, all of them non-simple. `text/plain` gets 415.
  - `GET` sends .md / .html as `text/plain; charset=utf-8` + `content-disposition: attachment` + `CSP: sandbox` + `nosniff`.
  - Every type is now served with `cache-control: private, no-cache` + an ETag (`id-size-at`), instead of `immutable` from ticket 16. SQLite reuses the id of the last deleted row, and a browser showed the old file. A test covers it.

  **MCP**: `attach_card_file(ref, data | text, filename?)` replaces `attach_card_image`, which never shipped. It takes exactly one of `data` and `text`, and `text` needs a filename. `get_card_attachment` returns .md / .html as `text` content. The Agent instructions and the spec are updated. **Page**:
  - The row is "ไฟล์แนบ": images in `wa-lightbox`, .md / .html as `wa-button` chips (MD / HTML).
  - The picker, paste and drop take .md / .html. The page sets their type from the extension, because browsers often leave it empty, and inserts `[name](url)`.
  - Links to attachments in the detail, and inside a rendered .md, open the board's viewers (`data-md-attachment`). Links to deleted files show "(ถูกลบแล้ว)".
  - .md opens in a `wa-dialog` with the safe renderer. .html opens in `<iframe sandbox>` (no `allow-scripts` / `allow-same-origin`) through `srcdoc`. `previewDocument()` parses the file with `DOMParser`, which is inert, removes `<base>`, `meta[http-equiv]`, `href`, `action`, `formaction` and `target`, puts a meta CSP first (`default-src 'none'`, inline styles and `data:` images only), and keeps the doctype. Both viewers have a download button.
  - New token `--file-preview-bg` (the HTML preview is on white in both themes). `apiText()` was added to `format.ts`.

  **Tests**: `test/attachments.test.ts` (19 tests; 210 in the whole suite). **Checked in a real browser** on a separate port and DB:
  - In an attached HTML file, `<script>` did not run (the page never changed to "SCRIPT RAN"), an outside image did not load, and the link and form lost their targets and meta refresh did not navigate.
  - .md renders, with its `<script>` shown as text. A link in the detail opens the viewer, and a link inside a .md opens a second viewer.
  - A .md dropped with an empty type is stored as `text/markdown`.
- 2026-12-16 — Code review fixes:
  - The page uses `isImageType` from domain.
  - Renames: `noun` → `attachmentNoun`, `ACCEPT` → `PICKER_ACCEPT`.
  - Attachment links pass through `esc()` like the others.
  - `linkMarkdown` / `imageMarkdown` share one escaping function.
  - `apiText()` replaces the raw fetch.
  - The HTML preview removes links, forms, base and meta refresh, because CSP doesn't stop navigation.
  - Links inside the .md viewer open in the board.
  - Not changed: the client's extension → type map (it has to pick the upload content-type) and the inline / attachment decision in REST (it is serving policy, not a domain rule).
