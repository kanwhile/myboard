# 12: Installer คำสั่งเดียว + CLI `devboard`

**What to build:** บนเครื่องใหม่ (macOS หรือ Linux) ฉันรันคำสั่งเดียวแล้วได้บอร์ดที่รันอยู่และเปิดเองทุกครั้งที่ login — ไม่ต้องลง Bun / Node ไม่ต้องใช้ sudo ติดตั้งได้ทั้งแบบดาวน์โหลดจาก GitHub Releases และแบบใช้ไฟล์ binary ที่ copy มาเอง จากนั้นใช้ `devboard start / stop / status / open / logs / update / uninstall` ควบคุมได้จาก terminal (ดู ADR-0002)

**Blocked by:** 01 — Walking skeleton

**Status:** done

- [x] build ได้ binary ไฟล์เดียวต่อ target: macOS arm64 / x64, Linux x64 / arm64 ที่รวม server หน้าเว็บ และ SQLite — รันบนเครื่องที่ไม่มี Bun / Node ได้
- [x] binary เดียวเป็นทั้ง server (`serve`) และ CLI (`start`, `stop`, `status`, `open`, `logs`, `update`, `uninstall`, `version`)
- [x] installer ตรวจ OS + ชิป แล้วเลือก binary ถูกตัว; ติดตั้งจาก Releases หรือจากไฟล์ในเครื่องได้ และตรวจ checksum ก่อนติดตั้ง
- [x] ติดตั้งโดยไม่ใช้ sudo: binary อยู่ใน bin ของผู้ใช้ (บอกวิธีเพิ่ม PATH ถ้ายังไม่มี), ข้อมูล / config / log อยู่ในโฟลเดอร์ข้อมูลของผู้ใช้
- [x] ลงทะเบียน service แบบผู้ใช้ (launchd user agent / systemd --user) ให้บอร์ดเปิดเองเมื่อ login และ restart เมื่อล้ม
- [x] ถ้าพอร์ต 4545 ถูกใช้ เลือกพอร์ตว่างให้และบันทึกไว้ใน config; CLI ทุกคำสั่งใช้พอร์ตจาก config
- [x] `status` แสดงเวอร์ชัน พอร์ต URL ที่เก็บข้อมูล สถานะ service และจำนวน Agent ที่เชื่อมอยู่
- [x] schema ของ SQLite มีเลขเวอร์ชันและ migration ที่รันตอน start
- [x] `update` เทียบเวอร์ชันกับ Releases → สำรองฐานข้อมูล → แทน binary → restart service; ข้อมูลเดิมอยู่ครบหลังอัปเดต
- [x] `uninstall` ถอน service และ binary; ลบข้อมูลเฉพาะเมื่อยืนยัน
- [x] CI build ทุก target แล้วแนบ binary + checksum + installer ใน GitHub Release (ช่องทางติดตั้งจากไฟล์ใช้ได้แม้ยังไม่มี repo)
- [x] smoke test รัน binary จริงด้วย HOME ชั่วคราวและพอร์ตสุ่ม บน macOS + Linux: install จากไฟล์ → `status` → เรียก HTTP API ได้ → `update` จากเวอร์ชันเก่าแล้วข้อมูลยังอยู่ → `uninstall` ไม่ลบข้อมูลถ้าไม่ยืนยัน (ตรวจไฟล์ service ที่สร้าง ไม่ลงทะเบียนจริง)
- [x] README บอกคำสั่งติดตั้งทั้งสองแบบและคำสั่ง CLI

## Comments

- 2026-12-16 — Implemented: `src/main.ts` is now the `devboard` CLI + server (`serve`, `setup`, `start`, `stop`, `status [--json]`, `open`, `logs`, `update [--file]`, `uninstall [--purge]`, `version`) in `src/cli/`; `install.sh` (Releases or `--file`, OS/chip detection, SHA256 check, `~/.local/bin`, PATH hint); `scripts/build.ts` (`bun run build [--target all]` → `dist/` with binaries, `SHA256SUMS`, `VERSION`, `install.sh`); `GET /api/health` (version, schema version, connected Agents); fonts bundled in `public/fonts/` (offline); data in the user data folder. CI `.github/workflows/release.yml`: test + typecheck + smoke on macOS / Linux x64 / Linux arm64, release on tag `v*`. Run: `bun test` (36 tests after merging ticket 03), `bun run smoke` (8 tests, real binaries in a temp HOME, `DEVBOARD_SERVICE=none`). Verified locally on macOS arm64 only; all 4 targets cross-compile, Linux smoke runs in CI only. Follow-ups: set the GitHub repo (CI fills it via `--repo $GITHUB_REPOSITORY`; locally built binaries need `DEVBOARD_RELEASE_URL` or `update --file`); connected Agents = not revoked and not offline (via ticket 03's `AgentDesk`); real launchd / systemd registration is not exercised by tests; local `--file` install of a lone binary without `SHA256SUMS` warns instead of failing.
- 2026-12-16 — Code review fixes. `devboard seed` refuses a database that already has ระบบ unless `--force` (sample data would mix into real work); `serve --seed` warns and skips instead of exiting. `setup` and `seed` are in the spec's CLI list, README and `devboard help`. Smoke test: `seed fills an empty database but refuses one that already has ระบบ unless --force`. The API's new Origin/Host guard leaves the CLI unchanged (it sends no Origin).
- 2026-12-17 — Fixed: `devboard update` could leave the board stopped under launchd. `stopBoard` returned when the port closed, while the old process was still shutting down, and launchd ignores a `kickstart` for a live job. It now waits for the process to exit, and a failed `kickstart` is an error. `smoke/service.test.ts` covers it with a fake `launchctl` (macOS only). MCP `serverInfo.version` now comes from `src/version.ts`. Version → 0.2.0.
