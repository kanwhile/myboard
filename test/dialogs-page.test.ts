import { afterEach, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";

/**
 * The three dialogs (redesign ticket 11): เพิ่มระบบ, จดโน้ต and ตรวจแผน are
 * drawn in the browser, so this checks that the served page and bundle carry
 * what the owner picks from and reads in them.
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function page(): Promise<{ html: string; bundle: string }> {
  const html = await (await board.get("/")).text();
  const urls = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map((m) => m[1]!);
  const bodies = await Promise.all(urls.map(async (u) => (await board.get(new URL(u, board.url).pathname)).text()));
  return { html, bundle: bodies.join("\n") };
}

test("the เพิ่มระบบ dialog picks เฟส and สุขภาพงาน with chips and keeps every field", async () => {
  board = await startTestBoard();

  const { html } = await page();
  const dialog = html.slice(html.indexOf('id="addDialog"'), html.indexOf("</wa-dialog>", html.indexOf('id="addDialog"')));

  expect(dialog).toMatch(/<wa-radio-group[^>]*name="phase"[^>]*class="choice"/);
  expect(dialog).toMatch(/<wa-radio-group[^>]*name="health"[^>]*class="choice"/);
  const fields = ["name", "code", "category", "nextFocus", "stack", "targetDate", "blocker"];
  expect(fields.filter((f) => !dialog.includes(`name="${f}"`))).toEqual([]);
});

test("the จดโน้ต and ตรวจแผน dialogs ship their new parts", async () => {
  board = await startTestBoard();

  const { bundle } = await page();

  const words = [
    "จดเร็วจากทุกหน้า",
    "plan-sheet-head",
    "ความเห็นล่าสุดของคุณ",
    "plan-sticky",
    "ขอแก้แทนการอนุมัติ",
    "อนุมัติทั้งหมดเข้าคิว",
  ];
  expect(words.filter((w) => !bundle.includes(w))).toEqual([]);
});
