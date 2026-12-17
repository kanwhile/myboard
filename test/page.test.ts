import { afterEach, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { startTestBoard, type TestBoard } from "./helpers.ts";

/**
 * The page and its UI kit (Web Awesome, ADR-0004) are bundled into the board:
 * nothing is loaded from a CDN, so the page works offline (ADR-0002).
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

/** `src` / `href` of every script and stylesheet the page loads. */
function assetUrls(html: string): string[] {
  const tags = html.match(/<(script|link)\b[^>]*>/g) ?? [];
  return tags.flatMap((tag) => {
    const m = tag.match(/\b(?:src|href)="([^"]+)"/);
    return m ? [m[1]!] : [];
  });
}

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

/** The served page plus every script and stylesheet it loads, as one string. */
async function pageBundle(): Promise<{ html: string; bundle: string }> {
  const html = await (await board.get("/")).text();
  const bodies = await Promise.all(
    assetUrls(html).map(async (u) => (await board.get(new URL(u, board.url).pathname)).text()),
  );
  return { html, bundle: bodies.join("\n") };
}

test("the page bundle includes the Web Awesome components and theme", async () => {
  board = await startTestBoard();

  const { bundle } = await pageBundle();

  const components = ["wa-button", "wa-dialog", "wa-drawer", "wa-input", "wa-select", "wa-badge", "wa-tab-group", "wa-toast", "wa-lightbox"];
  expect(components.filter((tag) => !bundle.includes(`"${tag}"`))).toEqual([]);
  // Theme tokens bound to DESIGN.md (Daily Brief): one primary blue, the warm
  // paper canvas of the light theme and the warm dark canvas of `.wa-dark`.
  const theme = ["--wa-color-brand-fill-loud", "#2f6fde", "#f4f1ec", "#191714"];
  expect(theme.filter((token) => !bundle.toLowerCase().includes(token))).toEqual([]);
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

  const { html, bundle } = await pageBundle();

  // The kit's own code may carry such characters; only what the board writes counts.
  const modules = join(import.meta.dir, "../node_modules");
  const kit = new Set([...pictographsIn(join(modules, "@awesome.me/webawesome/dist")), ...pictographsIn(join(modules, "marked/lib"))]);
  const own = [...`${html}\n${bundle}`.matchAll(PICTOGRAPH)].map((m) => m[0]).filter((ch) => !kit.has(ch));
  expect([...new Set(own)]).toEqual([]);
});

test("รอคุณ is a pile of sheets with an answer for every kind of todo and for plans", async () => {
  board = await startTestBoard();

  const { bundle } = await pageBundle();

  // One phrase from each answer area (spec "รอคุณ: กองกระดาษ ตอบทีละแผ่น"), the stamp, skip and the empty pile.
  const phrases = ["ใส่ค่าที่ปลายทางแล้ว", "ส่งคำตอบ", "ล็อกอินแล้ว", "ขอแก้", "อนุมัติทั้งหมดเข้าคิว", "ทำแล้ว", "Agent รออยู่", "ข้ามไปก่อน", "ไม่มีอะไรรอคุณแล้ว", "เสร็จวันนี้"];
  expect(phrases.filter((p) => !bundle.includes(p))).toEqual([]);
});
