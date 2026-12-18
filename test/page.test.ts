import { afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assetUrls, pageBundle, startTestBoard, type TestBoard } from "./helpers.ts";

/**
 * The page and its UI kit (Web Awesome, ADR-0004) are bundled into the board:
 * nothing is loaded from a CDN, so the page works offline (ADR-0002).
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

test("the page loads every script and stylesheet from the board itself", async () => {
  board = await startTestBoard();

  const html = await (await board.get("/")).text();
  const urls = assetUrls(html);

  expect(urls.length).toBeGreaterThan(0);
  for (const url of urls) {
    expect(new URL(url, board.url).origin).toBe(board.url);
    expect((await board.get(new URL(url, board.url).pathname)).status).toBe(200);
  }
  expect(html).not.toMatch(/https?:\/\/(?!127\.0\.0\.1)[^"'\s]*(webawesome|fontawesome|jsdelivr|unpkg)/);
});

test("the page bundle includes the Web Awesome components and theme", async () => {
  board = await startTestBoard();

  const { bundle } = await pageBundle(board);

  const components = ["wa-button", "wa-dialog", "wa-drawer", "wa-input", "wa-select", "wa-badge", "wa-tab-group", "wa-toast", "wa-lightbox"];
  expect(components.filter((tag) => !bundle.includes(`"${tag}"`))).toEqual([]);
  // Theme tokens bound to DESIGN.md (Daily Brief): one primary blue, the warm
  // paper canvas of the light theme and the warm dark canvas of `.wa-dark`.
  const theme = ["--wa-color-brand-fill-loud", "#2f6fde", "#f4f1ec", "#191714"];
  expect(theme.filter((token) => !bundle.toLowerCase().includes(token))).toEqual([]);
});

test("every icon the board's own markup names is in the bundled icon set", async () => {
  board = await startTestBoard();

  const { bundle } = await pageBundle(board);

  // The default icon library is the board's own SVG map (kit.ts): `name: '<path …'`.
  const registered = new Set(
    [...bundle.matchAll(/[{,]\s*(?:"([a-z0-9-]+)"|([a-z0-9]+))\s*:\s*'<(?:path|circle|rect|line|polyline|polygon|ellipse|g)\b/g)].map((m) => m[1] ?? m[2]),
  );
  expect(registered.has("circle-half-stroke")).toBe(true);
  // A literal name with no `library=` goes to that map; an unknown name renders as blank space.
  const named = [...bundle.matchAll(/<wa-icon\b([^>]*)>/g)]
    .map((m) => m[1]!)
    .filter((attrs) => !/\blibrary=/.test(attrs))
    .map((attrs) => /\bname=\\?"([a-z0-9-]+)\\?"/.exec(attrs)?.[1])
    .filter((name): name is string => !!name);
  expect(named.length).toBeGreaterThan(10);
  expect([...new Set(named.filter((name) => !registered.has(name)))].sort()).toEqual([]);
});

/** Every Extended_Pictographic character in the files of an installed package. */
function pictographsIn(dir: string): Set<string> {
  const found = new Set<string>();
  for (const file of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!file.isFile() || !/\.(js|css)$/.test(file.name)) continue;
    for (const ch of readFileSync(join(file.parentPath, file.name), "utf8").match(PICTOGRAPH) ?? []) found.add(ch);
  }
  return found;
}

const PICTOGRAPH = /\p{Extended_Pictographic}/gu;

test("the board's own UI text has no emoji (DESIGN.md: icons come from the kit)", async () => {
  board = await startTestBoard();

  const { html, bundle } = await pageBundle(board);

  // The kit's own code may carry such characters; only what the board writes counts.
  const modules = join(import.meta.dir, "../node_modules");
  const kit = new Set([...pictographsIn(join(modules, "@awesome.me/webawesome/dist")), ...pictographsIn(join(modules, "marked/lib"))]);
  const own = [...`${html}\n${bundle}`.matchAll(PICTOGRAPH)].map((m) => m[0]).filter((ch) => !kit.has(ch));
  expect([...new Set(own)]).toEqual([]);
});

test("รอคุณ is a pile of sheets with an answer for every kind of todo and for plans", async () => {
  board = await startTestBoard();

  const { bundle } = await pageBundle(board);

  // One phrase from each answer area (spec "รอคุณ: กองกระดาษ ตอบทีละแผ่น"), the stamp, skip and the empty pile.
  const phrases = ["ใส่ค่าที่ปลายทางแล้ว", "ส่งคำตอบ", "ล็อกอินแล้ว", "ขอแก้", "อนุมัติทั้งหมดเข้าคิว", "ทำแล้ว", "Agent รออยู่", "ข้ามไปก่อน", "ไม่มีอะไรรอคุณแล้ว", "เสร็จวันนี้"];
  expect(phrases.filter((p) => !bundle.includes(p))).toEqual([]);
});

test("the page shows ทดสอบบน staging: its lane, staging link, คิว section and UAT todo", async () => {
  board = await startTestBoard();

  const { bundle } = await pageBundle(board);

  // Lanes in order: …รอรีวิว PR, ทดสอบบน staging, เสร็จ.
  const lanes = [...bundle.matchAll(/\{status:"([a-z-]+)",label:"[^"]*",shows:\[/g)].map((m) => m[1]);
  expect(lanes).toEqual(["queued", "in-progress", "in-review", "on-staging", "done"]);
  const wanted = [
    '"on-staging":"ทดสอบบน staging"', // one label for the lane's status, pill and status picker
    "เปิด staging", // a card on staging links to the ระบบ's staging (next to its PR)
    "รอทดสอบบน staging", // the คิว tab's section
    "ไม่ผ่าน — ขอแก้", // the UAT todo in รอคุณ: ผ่าน / ไม่ผ่าน — ขอแก้
  ];
  expect(wanted.filter((s) => !bundle.includes(s))).toEqual([]);
});
