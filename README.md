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
devboard machine add <ชื่อ> | list | remove <ชื่อ>
                              (ที่เครื่อง server) เพิ่ม / ดู / ถอดเครื่องอื่น — add แสดง token ของเครื่องครั้งเดียว
devboard runner setup --board <url> --token <token>
                              (ที่เครื่องอื่น) ตั้งค่าตัวรันประจำเครื่อง เขียนแค่ runner.json (0600) ไม่สร้างบอร์ดในเครื่องนั้น
devboard runner               รันตัวรันค้างไว้ เครื่องนั้นขึ้น "ต่ออยู่" ในหน้า Agents; ต่อบอร์ดไม่ได้ก็ลองใหม่เอง
devboard connect <agent> --board <url>
                              (ที่เครื่องอื่น) เชื่อม MCP ของ Agent บนเครื่องนั้นกับบอร์ดกลาง — URL คือที่ SSH tunnel มาถึง เช่น http://127.0.0.1:4545
                              ไม่ใส่ --board: ใช้บอร์ดใน runner.json ถ้าตั้งตัวรันไว้ ไม่งั้นใช้บอร์ดในเครื่อง (`devboard token …` รับ --board เหมือนกัน)
devboard version
devboard serve [--seed]       รัน server ตรง ๆ (ที่ service เรียก)
devboard seed [--force]       ใส่ระบบตัวอย่าง — ฐานข้อมูลที่มีระบบอยู่แล้วต้องใส่ --force
devboard setup                ตั้งค่าหลังติดตั้ง (install.sh เรียกเอง)
```

### รัน Ticket จากบอร์ด

กด "รัน" ใน Ticket หรือแท็บคิว บอร์ดเปิด OpenCode เบื้องหลังใน worktree แยกของ repo ให้ทำจนเปิด PR ถ้ารีวิวแล้วไม่ผ่าน กด "ขอแก้" แล้ว "รันแก้ตามรีวิว" ให้แก้ใน PR เดิม ถ้าผ่าน merge ใน GitHub แล้วบอร์ดปิด Ticket ให้ (ต้องล็อกอิน `gh` ไว้)
ต้องมี `opencode` ในเครื่อง เชื่อมบอร์ดแล้ว (`devboard connect opencode`) และตั้ง path ของ repo ในหน้าระบบ (ถ้ายังไม่ตั้ง บอร์ดจะถามตอนกด)
OpenCode รันแบบไม่ถามสิทธิ์ (`--auto`) และ worktree ไม่ใช่ sandbox — ดู ADR-0006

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
