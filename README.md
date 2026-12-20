# Dev Command Center (`devboard`)

บอร์ดกลางติดตามระบบที่กำลังพัฒนา รันในเครื่องของคุณเอง (127.0.0.1) ข้อมูลเก็บใน SQLite ของเครื่องนั้น

## ติดตั้ง

ใช้ได้บน macOS (Apple Silicon / Intel) และ Linux (x64 / arm64) ไม่ต้องลง Bun / Node และไม่ต้องใช้ sudo
installer เลือก binary ตาม OS + ชิปให้เอง ตรวจ checksum แล้ววาง `devboard` ไว้ที่ `~/.local/bin`
ลงทะเบียน service แบบผู้ใช้ (launchd user agent / systemd --user) ให้บอร์ดเปิดเองเมื่อ login และ restart เมื่อล้ม แล้วเปิดบอร์ดในเบราว์เซอร์

**แบบที่ 1: ดาวน์โหลดจาก GitHub Releases**

```sh
curl -fsSL https://github.com/<owner>/<repo>/releases/latest/download/install.sh | sh
# เวอร์ชันที่ระบุ:  … | sh -s -- --version 0.2.0
```

**แบบที่ 2: จากไฟล์ binary ในเครื่อง (ไม่ต้องใช้เน็ต / ยังไม่ต้องมี repo ออนไลน์)**

```sh
bun run build                       # หรือ copy โฟลเดอร์ dist/ มาจากเครื่องอื่น
sh dist/install.sh --file dist/     # เลือก devboard-<os>-<arch> ในโฟลเดอร์ และตรวจกับ SHA256SUMS
sh dist/install.sh --file ./devboard-darwin-arm64   # หรือชี้ไฟล์เดียว (ตรวจ checksum ถ้ามี SHA256SUMS ข้างไฟล์)
```

ถ้า `~/.local/bin` ยังไม่อยู่ใน `PATH` installer จะบอกบรรทัดที่ต้องเพิ่ม
ถ้าพอร์ต 4545 ถูกใช้อยู่ installer เลือกพอร์ตว่างให้และบันทึกไว้ใน config — ทุกคำสั่งใช้พอร์ตนั้น

| | macOS | Linux |
|---|---|---|
| ข้อมูล + config | `~/Library/Application Support/devboard/` | `~/.local/share/devboard/` + `~/.config/devboard/config.json` |
| log | `~/Library/Logs/devboard/devboard.log` | `~/.local/state/devboard/devboard.log` |
| service | `~/Library/LaunchAgents/dev.devboard.plist` | `~/.config/systemd/user/devboard.service` |

ตัวแปรที่ปรับได้ตอนติดตั้ง: `DEVBOARD_BIN_DIR`, `DEVBOARD_PORT` (พอร์ตที่อยากได้), `DEVBOARD_RELEASE_URL`,
`DEVBOARD_SERVICE=launchd|systemd|none` (`none` = รันเป็น background process ธรรมดา ไม่เปิดเองตอน login), `DEVBOARD_NO_BROWSER=1`

## คำสั่ง `devboard`

```text
devboard status [--json]      เวอร์ชัน พอร์ต URL ที่เก็บข้อมูล สถานะ service และจำนวน Agent ที่เชื่อมอยู่
devboard start | stop         เปิด / หยุดบอร์ด
devboard open                 เปิดบอร์ดในเบราว์เซอร์
devboard logs [-f] [-n N]     ดู log
devboard update [--force] [--file <binary>]
                              เทียบเวอร์ชันกับ Releases → สำรองฐานข้อมูล (backups/) → แทน binary → restart
devboard uninstall [--purge]  ถอน service และ binary; ถามก่อนลบข้อมูล (--purge = ลบเลย)
devboard remote enable <url> [--name <ชื่อเครื่อง>]
                              ส่ง todo ที่เปิดอยู่ไปกระจกอ่านอย่างเดียว (ENROLL_KEY จาก DEVBOARD_MIRROR_KEY หรือ --key)
devboard remote disable       หยุดส่งและสั่งลบข้อมูลของเครื่องนี้ที่กระจก
devboard remote status        ผลการส่งล่าสุด (ค่าเริ่มต้น: ปิด)
devboard machine add <ชื่อ> | list | remove <ชื่อ> [--yes]
                              (ที่เครื่อง server) เพิ่ม / ดู / ถอดเครื่องอื่น — add แสดง token ของเครื่องครั้งเดียว
devboard runner setup --board <url> --token <token> [--ssh <user@host> [--port <n>]] [--yes]
                              (ที่เครื่องอื่น) ตั้งเครื่องนั้นเป็นตัวรันประจำเครื่อง: เขียน runner.json (0600) และลง service
                              ที่รัน `devboard runner` — ไม่สร้างบอร์ดในเครื่องนั้น (ดู "เพิ่มเครื่องที่สอง")
devboard runner repo add <code> <path> | list | remove <code>
                              (ที่เครื่องอื่น) บอกว่า repo ของระบบอยู่ที่ไหนบนเครื่องนั้น — path เก็บใน runner.json ของเครื่องนั้น
                              บอร์ดรู้แค่รหัสระบบกับ owner/repo ของ origin
devboard runner               รันตัวรันเอง (ที่ service เรียก) เครื่องนั้นขึ้น "ต่ออยู่" ในหน้า Agents; ต่อบอร์ดไม่ได้ก็ลองใหม่เอง
devboard connect <agent> --board <url>
                              (ที่เครื่องอื่น) เชื่อม MCP ของ Agent บนเครื่องนั้นกับบอร์ดกลาง — URL คือที่ SSH tunnel มาถึง เช่น http://127.0.0.1:4545
                              ไม่ใส่ --board: ใช้บอร์ดใน runner.json ถ้าตั้งตัวรันไว้ ไม่งั้นใช้บอร์ดในเครื่อง (`devboard token …` รับ --board เหมือนกัน)
devboard version
devboard serve [--seed]       รัน server ตรง ๆ (ที่ service เรียก)
devboard seed [--force]       ใส่ระบบตัวอย่าง — ฐานข้อมูลที่มีระบบอยู่แล้วต้องใส่ --force
devboard setup                ตั้งค่าหลังติดตั้ง (install.sh เรียกเอง)
```

### เพิ่มเครื่องที่สอง (ตัวรันประจำเครื่อง)

บอร์ดมีตัวเดียวที่เครื่อง server เครื่องอื่นไม่มีฐานข้อมูลของตัวเอง แต่ติดตั้ง `devboard` ในโหมดตัวรัน: เปิดเครื่องมาตัวรันต่อบอร์ดกลางเอง เปิด SSH tunnel ให้เอง และหน้าบอร์ดเปิดได้ที่ URL เดิมทุกครั้ง (ADR-0007) ทำครั้งเดียว:

1. **ที่เครื่อง server** เปิดรับ SSH: macOS → System Settings › General › Sharing › Remote Login (Linux: เปิด `sshd`) แล้วลองจากเครื่องที่สองว่า `ssh <user@server> true` ผ่านโดยไม่ถามรหัสผ่าน (ใช้ key หรือ ssh-agent — ครั้งแรกนี้ยังเป็นการรับ host key ของ server ด้วย)
2. **ที่เครื่อง server** `devboard machine add macbook` — ได้ token ของเครื่อง (แสดงครั้งเดียว) และบรรทัดคำสั่งสำหรับขั้นถัดไป
3. **ที่เครื่องที่สอง** ติดตั้งเป็นตัวรัน (ถ้ามี `devboard` อยู่แล้วใช้ `devboard runner setup …` ด้วย option เดียวกัน):

   ```sh
   sh install.sh --runner --board http://127.0.0.1:4545 --token dvm_… --ssh <user@server>
   ```

   `--board` คือ URL ที่เครื่องนี้ใช้เปิดบอร์ด (พอร์ตในเครื่องนี้) · `--ssh` ให้ตัวรันเปิด `ssh -N -L` ไปที่พอร์ตของบอร์ดบนเครื่อง server และต่อใหม่เองเมื่อหลุด · `--port <n>` ถ้าพอร์ตของบอร์ดที่ server ไม่ตรงกับพอร์ตใน `--board` · พอร์ต SSH ที่ไม่ใช่ 22 หรือ key เฉพาะ ตั้งใน `~/.ssh/config` แล้วใช้ชื่อ Host แทน `user@server`
   ไม่มีการเก็บรหัสผ่าน และตัวรันไม่ถามอะไรตอนรัน (`BatchMode`) — key ที่มี passphrase ต้องอยู่ใน ssh-agent / Keychain
4. **ที่เครื่องที่สอง** เชื่อม Agent กับบอร์ดกลาง: `devboard connect opencode` (และ `claude-code` ถ้าใช้; บนเครื่องตัวรันไม่ต้องใส่ `--board` — ใช้บอร์ดใน `runner.json`) — ตัวรันไม่รับงานถ้า OpenCode ของเครื่องนั้นยังไม่ได้เชื่อม
5. **ที่เครื่องที่สอง** บอกว่า repo ของระบบไหนอยู่ที่ไหน: `devboard runner repo add <code> <path>`
6. กด "รัน" ที่ Ticket จากหน้าบอร์ด (เปิดจากเครื่องไหนก็ได้): ถ้ามีมากกว่าหนึ่งเครื่องที่รันระบบนั้นได้ หน้าบอร์ดถามว่าจะรันที่เครื่องไหน · Ticket ที่ทำค้างอยู่รันต่อบนเครื่องเดิมเสมอ (session และงานที่ยังไม่ push อยู่ใน worktree ที่นั่น) ส่วนการแก้ PR รันบนเครื่องไหนก็ได้ · รันได้ทีละงานต่อระบบนับรวมทุกเครื่อง · เครื่องที่ไม่ได้ต่ออยู่รับงานไม่ได้ และถ้าเครื่องไม่ตอบว่าเริ่มได้ใน 60 วินาที งานนั้นถูกยกเลิก (Ticket อยู่ที่เดิม) · log ของการรันอยู่ที่เครื่องที่รัน (`runs/` ในโฟลเดอร์ข้อมูลของ devboard)
7. ตัวรัน restart, เครื่องหลับ หรือเครือข่ายหลุดกลางการรัน: OpenCode เดินต่อเอง ระหว่างนั้น Ticket แสดง "ขาดการติดต่อกับเครื่อง … ตั้งแต่ …" (ยังไม่ถือว่าจบ และระบบนั้นยังรันงานที่สองไม่ได้) ตัวรันกลับมาแล้วรับช่วงดูต่อและรายงานผลเอง รวมถึงการรันที่จบไปตอนต่อบอร์ดไม่ได้หรือบอร์ดปิดอยู่ · เครื่องที่ไม่กลับมาแล้ว: ถอดเครื่อง (หน้า Agents หรือ `devboard machine remove`) การรันที่ค้างถูกปิดเป็นล้มเหลว แล้วรัน Ticket ต่อที่เครื่องอื่นได้ด้วย session และ worktree ใหม่ — งานที่ยังไม่ push บนเครื่องที่ถอดไม่ตามมา

จากนั้นบนเครื่องที่สอง `devboard status` บอก URL ของบอร์ด, ต่อได้ไหม, tunnel อยู่ไหม, ระบบที่ประกาศ และการรันที่ค้าง · `devboard open` เปิดหน้าบอร์ดกลางผ่าน tunnel · `start` / `stop` / `logs` / `update` / `uninstall` หมายถึงตัวรัน (`update` ไม่มีฐานข้อมูลให้สำรอง — อัปเดตให้เวอร์ชันตรงกับเครื่อง server)

| ของตัวรัน | macOS | Linux |
|---|---|---|
| config | `~/Library/Application Support/devboard/runner.json` | `~/.config/devboard/runner.json` |
| log | `~/Library/Logs/devboard/runner.log` | `~/.local/state/devboard/runner.log` |
| service | `~/Library/LaunchAgents/dev.devboard.runner.plist` | `~/.config/systemd/user/devboard-runner.service` |

เครื่องที่ติดตั้งบอร์ดไว้แล้วเปลี่ยนเป็นตัวรันได้ด้วยคำสั่งเดียวกัน: คำสั่งจะบอกว่าบอร์ดในเครื่องนั้นจะหยุดและถามก่อน (หรือใส่ `--yes`) service ของบอร์ดถูกถอน แต่ฐานข้อมูลเดิมไม่ถูกลบ (config เดิมย้ายไปเป็น `config.json.board`) — ข้อมูลในฐานข้อมูลเดิมไม่ได้ถูกรวมเข้าบอร์ดกลาง
บน Linux ที่รันเป็น `systemd --user` service จะไม่มี `SSH_AUTH_SOCK` ของ session: ใช้ key ที่ไม่มี passphrase สำหรับ tunnel นี้ หรือตั้ง `IdentityAgent` ใน `~/.ssh/config`

### รัน Ticket จากบอร์ด

กด "รัน" ใน Ticket หรือแท็บคิว บอร์ดเปิด OpenCode เบื้องหลังใน worktree แยกของ repo ให้ทำจนเปิด PR ถ้ารีวิวแล้วไม่ผ่าน กด "ขอแก้" แล้ว "รันแก้ตามรีวิว" ให้แก้ใน PR เดิม ถ้าผ่าน merge ใน GitHub แล้วบอร์ดปิด Ticket ให้ (ต้องล็อกอิน `gh` ไว้)
ต้องมี `opencode` ในเครื่อง เชื่อมบอร์ดแล้ว (`devboard connect opencode`) และตั้ง path ของ repo ในหน้าระบบ (ถ้ายังไม่ตั้ง บอร์ดจะถามตอนกด)
OpenCode รันแบบไม่ถามสิทธิ์ (`--auto`) และ worktree ไม่ใช่ sandbox — ดู ADR-0006
พอ PR merge และ Ticket ปิดแล้ว บอร์ด (หรือตัวรันของเครื่องที่รัน) ลบ worktree ใต้ `.claude/worktrees/` และ branch ในเครื่องให้เอง แต่ไม่ลบถ้ายังมีไฟล์ที่ไม่ commit หรือ commit ที่ยังไม่ push — Activity บอกเหตุผลและ path ให้ลบเอง · ไฟล์ที่ git ignore ใน worktree (เช่น `.env`) หายไปด้วย

### หน้า Sprint

เมนู "Sprint" รวม Ticket ทุกระบบ กรองด้วยระบบ / Type / Assignee ได้ทุกแท็บ มี 4 แท็บ:

- **Sprint Board** (`#/sprint`): 7 คอลัมน์ Backlog · Ready · in-progress · unclear · in-review · on-staging · done ในคอลัมน์เรียง priority → severity → ref · done แสดง 20 ใบล่าสุดและมีปุ่ม "ดูทั้งหมด" · ลากการ์ดได้ตามกฎเดียวกับหน้าระบบ · กรอง Sprint ได้
- **Current Sprint** (`#/sprint/current`): บอร์ดเดียวกันแต่แสดงเฉพาะ Sprint ปัจจุบัน และเป็นที่สร้าง แก้ เริ่ม และปิด Sprint · ตอนปิด Ticket ที่ done อยู่กับ Sprint เดิม ใบที่ยังไม่ done ย้ายไป Sprint ที่เลือกหรือถอดออกจาก Sprint
- **UAT Release** (`#/sprint/uat`): ตารางจัดกลุ่มตามรอบ UAT ใหม่สุดอยู่บน แสดงรอบ Prod ด้วย · เลือกหลายใบแล้วกด "ย้ายไปรอบ…" ได้ · Ticket ที่ไม่มีรอบ UAT ไม่แสดง
- **Agent Queue** (`#/sprint/queue`): Ticket ที่ queued จัดกลุ่มตาม Assignee เรียงตามคิว ใบที่ถูกบล็อกอยู่ท้ายกลุ่ม

Backlog และ Ready ไม่ใช่สถานะใหม่: Backlog คือ `draft` และ Ready คือ `queued` ฟอร์มเพิ่ม Ticket ในหน้าระบบเลือกได้ว่าลง Backlog หรือ Ready (ค่าเริ่มต้น Ready)
แก้ Sprint, Type, Severity, รอบ UAT (`uat-YYYY.MM.DD-N`) และรอบ Prod (`vYYYY.MM.DD-N`) ได้ใน drawer ของ Ticket · ปุ่ม "รอบใหม่วันนี้" เติมเลข N ถัดไปของวันนี้ · ตั้งรอบ UAT หรือรอบ Prod ไม่เปลี่ยนสถานะของ Ticket
Agent ตั้งช่องเหล่านี้ได้ด้วย MCP `set_card_fields` และดู Sprint ด้วย `list_sprints` แต่สร้าง เริ่ม หรือปิด Sprint ไม่ได้

ช่องเหล่านี้มาจาก migration 24 (ตาราง `sprints` และคอลัมน์ใหม่ใน `tickets` ว่างได้ทั้งหมด) ซึ่งรันเองตอน start
ถ้าต้องย้อนกลับ ให้หยุดบอร์ดก่อน แล้วรันสคริปต์จาก repo นี้ (ต้องมี Bun) โดยชี้ `devboard.sqlite` ในโฟลเดอร์ข้อมูล (ดูตารางใน "ติดตั้ง" หรือ `devboard status`):

```sh
devboard stop
bun scripts/rollback-sprint-fields.ts "$HOME/Library/Application Support/devboard/devboard.sqlite"   # macOS
```

สคริปต์ทำงานเฉพาะฐานข้อมูลที่ schema เป็น 24 สำรองไฟล์ไว้ข้างกันเป็น `<file>.before-sprint-rollback-<เวลา>.sqlite` ก่อน แล้วลบตารางและคอลัมน์ของ Sprint Board และลด `user_version` เป็น 23 · ข้อมูล Sprint และช่องใหม่ทั้งหมดหายไป (ยังอยู่ในไฟล์สำรอง) · ต้องใช้ binary เวอร์ชันก่อน Sprint Board ต่อ ไม่งั้นบอร์ดจะ migrate กลับเป็น 24 ตอน start

### ดู todo จากมือถือ (กระจกอ่านอย่างเดียว)

ปิดเป็นค่าเริ่มต้น เมื่อเปิด บอร์ดส่งเฉพาะ todo ที่ยังเปิดอยู่ (ชื่อ ประเภท รหัสระบบ ref Agent blocking เวลา ชื่อเครื่อง — ไม่มี detail / path / URL / ตัวเลือก) ออกไปที่ Todo Mirror บน Cloudflare Workers ของคุณเอง
ทางเดียว กระจกสั่งอะไรบอร์ดไม่ได้ (ADR-0003) — วิธี deploy และตั้ง Cloudflare Access: [`mirror/README.md`](mirror/README.md)

schema ของ SQLite มีเลขเวอร์ชัน (`PRAGMA user_version`) และ migration รันเองตอน start จึงอัปเดตได้โดยข้อมูลไม่หาย

## พัฒนา

```sh
bun install
bun start            # = devboard serve (ข้อมูลในโฟลเดอร์ข้อมูลของผู้ใช้ หรือ DEVBOARD_DB=…)
bun run seed         # ใส่ระบบตัวอย่าง (ฐานข้อมูลที่มีระบบแล้ว: bun run seed --force)
bun test             # test ผ่าน HTTP + SQLite ชั่วคราว
bun run test:mirror  # test ของ Todo Mirror บน runtime ของ Workers ในเครื่อง (ต้อง cd mirror && bun install ก่อน)
bun run typecheck
bun run build        # binary ของเครื่องนี้ → dist/  (--target all = ทุก target)
bun run smoke        # build binary จริง แล้ว install / status / update / uninstall ใน HOME ชั่วคราว
```

CI (`.github/workflows/release.yml`) รัน test + smoke บน macOS และ Linux ทุก push และเมื่อ push tag `v<version>`
จะ build ทุก target แล้วแนบ binary + `SHA256SUMS` + `VERSION` + `install.sh` ใน GitHub Release
