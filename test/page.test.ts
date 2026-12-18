import { afterEach, expect, test } from "bun:test";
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

test("the page bundle includes the Web Awesome components and theme", async () => {
  board = await startTestBoard();

  const html = await (await board.get("/")).text();
  const bodies = await Promise.all(
    assetUrls(html).map(async (u) => (await board.get(new URL(u, board.url).pathname)).text()),
  );
  const bundle = bodies.join("\n");

  const components = ["wa-button", "wa-dialog", "wa-input", "wa-select", "wa-badge", "wa-tab-group", "wa-toast", "wa-lightbox"];
  expect(components.filter((tag) => !bundle.includes(`"${tag}"`))).toEqual([]);
  // Theme tokens bound to DESIGN.md: Notion Blue brand on the warm paper canvas.
  const theme = ["--wa-color-brand-fill-loud", "#0075de", "#f6f5f4"];
  expect(theme.filter((token) => !bundle.toLowerCase().includes(token))).toEqual([]);
});

test("the page shows ทดสอบบน staging: its column, status colour, staging link, คิว section and UAT todo", async () => {
  board = await startTestBoard();

  const html = await (await board.get("/")).text();
  const bundle = (
    await Promise.all(assetUrls(html).map(async (u) => (await board.get(new URL(u, board.url).pathname)).text()))
  ).join("\n");

  // Columns in order: …รอรีวิว PR, ทดสอบบน staging, เสร็จ (one label for the column, pill and status picker).
  const columns = [...bundle.matchAll(/\{status:"([a-z-]+)",shows:\[/g)].map((m) => m[1]);
  expect(columns).toEqual(["queued", "in-progress", "in-review", "on-staging", "done"]);
  const wanted = [
    '"on-staging":"ทดสอบบน staging"',
    ".status-on-staging", // the column's dot
    "เปิด staging", // a card on staging links to the ระบบ's staging (next to its PR)
    "รอทดสอบบน staging", // the คิว tab's section
    "ไม่ผ่าน — ขอแก้", // the UAT todo in รอคุณ: tick = ผ่าน, this = ขอแก้
  ];
  expect(wanted.filter((s) => !bundle.includes(s))).toEqual([]);
});
