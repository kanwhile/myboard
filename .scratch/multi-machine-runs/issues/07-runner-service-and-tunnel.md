# 07: ติดตั้งเครื่องที่สองครั้งเดียวแล้วใช้ได้ตลอด

**What to build:** ฉันติดตั้ง devboard บนเครื่องที่สองในโหมดตัวรันครั้งเดียว หลังจากนั้นเปิดเครื่องมาตัวรันก็ต่อบอร์ดกลางเอง รวมถึงเปิด SSH tunnel ให้ และฉันเปิดหน้าบอร์ดบนเครื่องนั้นได้ที่ URL เดิมทุกครั้ง

**Blocked by:** 01 — เพิ่มเครื่องเข้าบอร์ด

**Status:** done

- [x] `devboard runner setup` ลงทะเบียน service ของผู้ใช้ (launchd / systemd --user, `KillMode=process` ตาม ADR-0006) ที่รัน `devboard runner` — ไม่ลง service ของบอร์ด; `install.sh` มีทางเลือกติดตั้งเป็นตัวรัน
- [x] `devboard runner setup --ssh <user@host> [--port <n>]`: ตัวรันเปิดและดูแล `ssh -N -L` ไปที่พอร์ตของบอร์ดบนเครื่อง server เอง ต่อใหม่เมื่อหลุด ใช้ key / agent ของผู้ใช้ (ไม่เก็บรหัสผ่าน) และไม่ถามอะไรตอนรันเป็น service (`BatchMode`)
- [x] `start` · `stop` · `status` · `logs` · `open` · `update` · `uninstall` ทำงานถูกบนเครื่องที่เป็นตัวรัน: `status` บอก URL ของบอร์ด, ต่อได้ไหม, tunnel อยู่ไหม, ระบบที่ประกาศ, การรันที่ค้าง; `open` เปิดหน้าบอร์ดกลางผ่าน tunnel
- [x] เครื่องที่ติดตั้งบอร์ดไว้แล้วเปลี่ยนเป็นตัวรันได้โดยไม่ลบฐานข้อมูลเดิม และบอกชัดว่าบอร์ดในเครื่องจะหยุด
- [x] `bun run smoke` ครอบคลุมการติดตั้งโหมดตัวรัน
- [x] README: ขั้นตอนเพิ่มเครื่องที่สองตั้งแต่ต้น (เปิด Remote Login ที่ server, `machine add`, `runner setup`, `connect`, `runner repo add`)

## Comments

- 2026-12-17 — Service and control `src/runner/service.ts` (own launchd label `dev.devboard.runner` / unit `devboard-runner.service`, via the generalised `ServiceUnit` in `src/cli/service.ts`), tunnel `src/runner/tunnel.ts`, the running runner's state file `src/runner/state.ts`, runner-machine `start/stop/status/logs/open/update/uninstall` in `src/runner/commands.ts` (dispatched in `src/main.ts` by `runnerMachine`), `setup` + tunnel supervision in `src/runner/cli.ts`, `install.sh --runner`. Tests: `test/runner-service.test.ts` (temp HOME, service `none`, fake ssh), `smoke/runner.test.ts` (built binary, `install.sh --runner`, label-aware fake launchctl for the board → runner conversion).
  - `--port` is the board's port on the server machine, not sshd's (that goes in `~/.ssh/config`).
  - `status` lists declared ระบบ and pending runs through `declaredRepos` / `pendingRuns` in `src/runner/commands.ts`; both are empty until tickets 04 / 05 fill them in.
  - Follow-ups: not exercised against a real launchd / systemd or a real sshd (fakes only) — try once by hand on the second machine; a runner machine turned back into a board needs `devboard uninstall` first; under `systemd --user` an agent-held key is not visible to the service (README).
