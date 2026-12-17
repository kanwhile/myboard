# 07: ติดตั้งเครื่องที่สองครั้งเดียวแล้วใช้ได้ตลอด

**What to build:** ฉันติดตั้ง devboard บนเครื่องที่สองในโหมดตัวรันครั้งเดียว หลังจากนั้นเปิดเครื่องมาตัวรันก็ต่อบอร์ดกลางเอง รวมถึงเปิด SSH tunnel ให้ และฉันเปิดหน้าบอร์ดบนเครื่องนั้นได้ที่ URL เดิมทุกครั้ง

**Blocked by:** 01 — เพิ่มเครื่องเข้าบอร์ด

**Status:** ready-for-agent

- [ ] `devboard runner setup` ลงทะเบียน service ของผู้ใช้ (launchd / systemd --user, `KillMode=process` ตาม ADR-0006) ที่รัน `devboard runner` — ไม่ลง service ของบอร์ด; `install.sh` มีทางเลือกติดตั้งเป็นตัวรัน
- [ ] `devboard runner setup --ssh <user@host> [--port <n>]`: ตัวรันเปิดและดูแล `ssh -N -L` ไปที่พอร์ตของบอร์ดบนเครื่อง server เอง ต่อใหม่เมื่อหลุด ใช้ key / agent ของผู้ใช้ (ไม่เก็บรหัสผ่าน) และไม่ถามอะไรตอนรันเป็น service (`BatchMode`)
- [ ] `start` · `stop` · `status` · `logs` · `open` · `update` · `uninstall` ทำงานถูกบนเครื่องที่เป็นตัวรัน: `status` บอก URL ของบอร์ด, ต่อได้ไหม, tunnel อยู่ไหม, ระบบที่ประกาศ, การรันที่ค้าง; `open` เปิดหน้าบอร์ดกลางผ่าน tunnel
- [ ] เครื่องที่ติดตั้งบอร์ดไว้แล้วเปลี่ยนเป็นตัวรันได้โดยไม่ลบฐานข้อมูลเดิม และบอกชัดว่าบอร์ดในเครื่องจะหยุด
- [ ] `bun run smoke` ครอบคลุมการติดตั้งโหมดตัวรัน
- [ ] README: ขั้นตอนเพิ่มเครื่องที่สองตั้งแต่ต้น (เปิด Remote Login ที่ server, `machine add`, `runner setup`, `connect`, `runner repo add`)

## Comments
