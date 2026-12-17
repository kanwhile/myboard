# 01: เพิ่มเครื่องเข้าบอร์ด และเห็นว่าต่ออยู่ไหม

**What to build:** ฉันเพิ่มเครื่องที่สองเข้าบอร์ดด้วย `devboard machine add` ที่เครื่อง server แล้วรัน `devboard runner` บนเครื่องนั้น หน้าบอร์ดแสดงรายชื่อเครื่องและบอกว่าเครื่องไหนต่ออยู่ ยังไม่มีการรันงาน

**Blocked by:** —

**Status:** done

- [x] ตาราง `machines`: ชื่อไม่ซ้ำ, hash ของ token, เห็นล่าสุด, เวอร์ชันของตัวรัน, ถูกถอดเมื่อ (migration ต่อท้าย)
- [x] REST ฝั่งเจ้าของ: เพิ่มเครื่อง (คืน token ครั้งเดียว), รายชื่อเครื่อง, ถอดเครื่อง (token ใช้ไม่ได้ทันที)
- [x] CLI ที่เครื่อง server: `devboard machine add <name>` · `list` · `remove <name>`
- [x] REST ของตัวรันใต้ `/api/runner/*` รับเฉพาะ Bearer token ของเครื่องที่ยังไม่ถูกถอด; heartbeat ส่งเลข protocol และเวอร์ชัน บอร์ดปฏิเสธ protocol ที่ไม่ตรงพร้อมข้อความให้ `devboard update`
- [x] `devboard runner setup --board <url> --token <t>` เขียน config (0600) ในโฟลเดอร์ config ของผู้ใช้ โดยไม่สร้างฐานข้อมูลหรือ service ของบอร์ด; `devboard runner` รันค้างและ heartbeat, ต่อบอร์ดไม่ได้ก็ลองใหม่เองโดยไม่ตาย
- [x] หน้าบอร์ดแสดงเครื่อง: ชื่อ, ต่ออยู่ / ไม่ได้ต่อ (ไม่เห็นเกิน 60 วินาที), เห็นล่าสุด — อัปเดตสดผ่าน SSE; ใช้ Web Awesome ตาม ADR-0004
- [x] test ผ่าน HTTP: token ผิด / ถูกถอด = 401, protocol ไม่ตรง = ปฏิเสธ, ตัวรันจริงเป็น process ทำให้เครื่องขึ้นว่าต่ออยู่

## Comments

- 2026-12-17 — Board: `src/core/machines.ts` (table `machines`, last migration), `src/http/machines-rest.ts` (`/api/machines*` for the owner, `/api/runner/*` behind `runnerRoute`: Bearer token → protocol → seen). Contract and protocol number: `src/runner/protocol.ts`. Runner: `src/runner/` (`cli.ts`, `client.ts`, `config.ts` — `runner.json` next to `config.json`, 0600). Server CLI: `src/cli/machine.ts`. Page: `public/machines.ts`, a section of the Agents page. Tests: `test/machines.test.ts` with `test/machine-helpers.ts` (throwaway HOME, the real runner as a process).
  - Protocol and runner version travel as headers on every runner request, not only the heartbeat; a mismatch is `426` with kind `protocol-mismatch` and does not count as connected.
  - `runner setup` checks the token with the board (`GET /api/runner/me`, which does not count as connected) before writing; `--no-check` writes without asking (for when the tunnel is not up yet).
  - Follow-ups: no token rotate (remove and add again); the server machine is not listed as a row; `devboard status` does not mention machines or the runner (ticket 07); the page section was checked once by hand in headless Chromium (list, live add, token dialog) — the automated test only covers its presence in the bundle; the runner process receiving a 426 is not tested (the board's answer is).
