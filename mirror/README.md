# Todo Mirror (`devboard-mirror`)

กระจกอ่านอย่างเดียวของ todo "รอคุณ" จากบอร์ดทุกเครื่อง (ADR-0003) — เปิดดูจากมือถือได้แม้เครื่องปิด
เป็น Cloudflare Worker + Durable Object หนึ่งตัว แยกจากบอร์ด (deploy เอง ครั้งเดียว)

- บอร์ด **ส่งออกทางเดียว**: `PUT /api/boards/:id` (snapshot ทั้งชุด) และ `DELETE /api/boards/:id` — กระจกไม่เคยเรียกกลับไปที่บอร์ด
- เก็บเฉพาะ snapshot ล่าสุดต่อบอร์ด และเฉพาะฟิลด์ใน whitelist (id, ประเภท, ชื่อ, รหัสระบบ, ref, Agent, blocking, เวลาสร้าง, ชื่อเครื่อง) — ฟิลด์อื่นถูกทิ้งตอนรับ
- `GET /` หน้าเว็บแบบมือถือ (ไม่มีฟอร์ม ปุ่ม หรือ script; รีเฟรชเองทุก 1 นาที) · `GET /api/todos` JSON เดียวกัน
- บอร์ดที่ไม่ได้ส่งอะไรมาเกิน `OFFLINE_AFTER_MINUTES` (15 นาที; บอร์ดส่ง heartbeat ทุก 5 นาที) แสดงเป็น **ออฟไลน์** พร้อมเวลาอัปเดตล่าสุด

## ความปลอดภัย

| ส่วน | ป้องกันด้วย |
|---|---|
| หน้าเว็บ `/` และ `/api/todos` | **Cloudflare Access** (ต้องตั้ง — ดูด้านล่าง) |
| `PUT` / `DELETE /api/boards/:id` | push token ต่อบอร์ด (บอร์ดสุ่มเอง กระจกเก็บแค่ SHA-256) · บอร์ดใหม่ต้องส่ง `ENROLL_KEY` ครั้งแรกครั้งเดียว |

token ผิดได้ 401 · ไม่ได้ตั้ง `ENROLL_KEY` = ไม่มีบอร์ดใหม่ลงทะเบียนได้เลย · บอร์ดที่ถูกลบต้องลงทะเบียนใหม่ด้วย `ENROLL_KEY`

## Deploy (ครั้งแรก)

ต้องมีบัญชี Cloudflare (แผน Free พอ — Durable Object แบบ SQLite ใช้ได้บน Free)

```sh
cd mirror
bun install
npx wrangler login                       # เปิดเบราว์เซอร์ให้ล็อกอิน Cloudflare
openssl rand -base64 32                  # สุ่ม ENROLL_KEY แล้วเก็บไว้ (เช่นใน password manager)
npx wrangler secret put ENROLL_KEY       # วางค่าที่สุ่มไว้
npx wrangler deploy                      # ได้ URL เช่น https://devboard-mirror.<subdomain>.workers.dev
```

`wrangler deploy` สร้าง Durable Object (`MirrorStore`) ให้เอง ไม่ต้องสร้าง KV / D1
อัปเดตโค้ดภายหลัง: `npx wrangler deploy` อีกครั้ง (ข้อมูลยังอยู่)

## ตั้ง Cloudflare Access ให้หน้าเว็บ (ต้องทำ)

หลัง deploy หน้าเว็บยังเปิดได้ทุกคนที่รู้ URL — ตั้ง Access ก่อนเปิดบอร์ดส่งข้อมูล

**แบบ A — workers.dev (ง่ายสุด)**

1. Cloudflare dashboard → **Workers & Pages** → `devboard-mirror` → **Settings** → **Domains & Routes**
2. ที่แถว `workers.dev` กด **Enable Cloudflare Access** → ได้ Access application ครอบทั้ง hostname
3. กด **Manage Cloudflare Access** (หรือไปที่ **Zero Trust → Access → Applications**) แก้ policy ให้ **Allow** เฉพาะอีเมลของคุณ (Include → Emails)
4. เพิ่ม application ที่สองให้ทางเข้าของบอร์ด: **Add an application → Self-hosted**
   - Domain: hostname เดียวกัน, Path: `api/boards`
   - Policy: Action **Bypass**, Include **Everyone**
   - path ที่เจาะจงกว่าชนะ จึงเฉพาะ `/api/boards/*` ผ่าน Access ไป (ที่นั่นใช้ push token / ENROLL_KEY แทน)

**แบบ B — custom domain (ถ้ามีโดเมนใน Cloudflare)**

1. เพิ่มใน `wrangler.jsonc`: `"routes": [{ "pattern": "todo.example.com", "custom_domain": true }]` และ `"workers_dev": false` (ปิด workers.dev ไม่ให้เข้าอ้อม Access) แล้ว `npx wrangler deploy`
2. **Zero Trust → Access → Applications → Add → Self-hosted**: domain `todo.example.com` ทั้งโดเมน, policy **Allow** อีเมลของคุณ
3. เพิ่ม application ที่สอง: domain เดียวกัน path `api/boards` policy **Bypass / Everyone**

**ตรวจ:** เปิด `https://<host>/` ในหน้าต่าง incognito ต้องเจอหน้า login ของ Access ·
`curl -i https://<host>/api/todos` ต้องได้ redirect / 403 ไม่ใช่ JSON ·
`curl -i -X PUT https://<host>/api/boards/xxxxxxxx` ต้องได้ 401 จาก Worker (แปลว่าบอร์ดส่งเข้าได้)

`preview_urls` ปิดไว้ใน `wrangler.jsonc` แล้ว เพราะ preview URL จะเข้าหน้าได้โดยไม่ผ่าน Access

## เปิดให้บอร์ดส่งข้อมูล (ทำที่แต่ละเครื่อง)

```sh
DEVBOARD_MIRROR_KEY='<ENROLL_KEY>' devboard remote enable https://devboard-mirror.<subdomain>.workers.dev --name "MacBook ที่บ้าน"
devboard remote status        # ผลการส่งล่าสุด (และอยู่ใน devboard status ด้วย)
devboard remote disable       # หยุดส่ง และสั่งลบข้อมูลของเครื่องนี้ที่กระจก
```

ค่าเริ่มต้นปิด · บอร์ดส่ง snapshot ทั้งชุดหลัง todo เปิด / ปิด / เปลี่ยน (รอ 2 วินาทีรวมการเปลี่ยนติดกัน) และทุก 5 นาที ·
ส่งไม่สำเร็จไม่กระทบบอร์ด — ลองใหม่เอง (30 วินาที เพิ่มเป็นเท่าตัวจนถึง 5 นาที) และแสดง error ใน `devboard remote status`

## พัฒนา / ทดสอบ (ในเครื่องเท่านั้น)

```sh
bun install
bun run test         # vitest บน runtime ของ Workers ในเครื่อง (@cloudflare/vitest-plugin) — ไม่ต่อ Cloudflare
bun run typecheck    # wrangler types --check + tsc
echo 'ENROLL_KEY="dev-key"' > .dev.vars && bun run dev   # wrangler dev ที่ http://127.0.0.1:8787
```

ลองกับบอร์ดจริงในเครื่อง: `devboard remote enable http://127.0.0.1:8787` (`DEVBOARD_MIRROR_KEY=dev-key`)
แก้ `wrangler.jsonc` แล้วรัน `bun run types` ให้ `worker-configuration.d.ts` ตรงกัน
