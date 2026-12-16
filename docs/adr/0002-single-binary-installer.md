# ADR-0002: แจกบอร์ดเป็น binary ไฟล์เดียว + installer คำสั่งเดียว

- สถานะ: ตัดสินแล้ว
- วันที่: 2026-12-16
- เกี่ยวข้อง: ADR-0001 (รันในเครื่องด้วย Bun + SQLite)

## บริบท

เจ้าของต้องการติดตั้งบอร์ดบนเครื่องอื่นได้ง่าย ๆ ตาม ADR-0001 แต่ละเครื่องรันบอร์ดของตัวเอง ข้อมูลไม่แชร์กัน เครื่องปลายทางอาจไม่มี Bun / Node และอาจไม่มีสิทธิ์ admin

ตัวเลือก: (1) binary ไฟล์เดียวจาก `bun build --compile` + shell installer, (2) แพ็กเกจ npm (`npx` / `bunx`) — ต้องมี runtime ในเครื่อง, (3) Homebrew tap — เฉพาะ Mac และยังต้องมีที่เก็บ binary, (4) clone repo แล้ว `bun install` — ต้องมี Bun และ toolchain

## การตัดสินใจ

- แจกเป็น **binary ไฟล์เดียว** ต่อแพลตฟอร์ม: macOS arm64 / x64, Linux x64 / arm64
- **Installer เป็น shell script ตัวเดียว** ติดตั้งได้ทั้งจาก GitHub Releases (`curl … | sh`) และจากไฟล์ binary ในเครื่อง (ไม่ต้องใช้เน็ต / ยังไม่ต้องมี repo ออนไลน์)
- ติดตั้งแบบ **ไม่ใช้ sudo**: binary ใน bin ของผู้ใช้, ข้อมูลในโฟลเดอร์ข้อมูลของผู้ใช้, service แบบผู้ใช้ (launchd user agent / systemd --user)
- binary เดียวกันเป็นทั้ง server และ CLI (`serve`, `start`, `stop`, `status`, `open`, `logs`, `connect`, `token`, `update`, `uninstall`, `version`)
- `connect <agent>` ตั้งค่า MCP ของ Agent ให้อัตโนมัติเท่าที่ Agent นั้นเปิดช่องให้ (OpenBot ต้องวางค่าเองในแอป)

## ผลที่ตามมา

- ต้องมี CI ที่ build ทุก target และแนบ checksum ใน Release — ต้องสร้าง repo บน GitHub ก่อนใช้ช่องทางดาวน์โหลด (ช่องทางติดตั้งจากไฟล์ใช้ได้ทันที)
- schema ของ SQLite ต้องมีเลขเวอร์ชันและ migration ที่รันตอน start เพื่อให้ `update` ปลอดภัย
- Windows, Homebrew, npm และการ sync ข้อมูลระหว่างเครื่องยังไม่ทำ — เพิ่มได้ภายหลังโดยไม่ต้องเปลี่ยนการตัดสินใจนี้
- installer + CLI อยู่นอก seam HTTP API จึงมี smoke test ของตัวเองที่รัน binary จริง
