import { afterEach, expect, test } from "bun:test";
import { pageBundle, startTestBoard, type TestBoard } from "./helpers.ts";

/**
 * The three dialogs (redesign ticket 11): เพิ่มระบบ, จดโน้ต and ตรวจแผน are
 * drawn in the browser, so this checks that the served page and bundle carry
 * what the owner picks from and reads in them.
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});


test("the เพิ่มระบบ dialog picks เฟส and สุขภาพงาน with chips and keeps every field", async () => {
  board = await startTestBoard();

  const { html } = await pageBundle(board);
  const dialog = html.slice(html.indexOf('id="addDialog"'), html.indexOf("</wa-dialog>", html.indexOf('id="addDialog"')));

  expect(dialog).toMatch(/<wa-radio-group[^>]*name="phase"[^>]*class="choice"/);
  expect(dialog).toMatch(/<wa-radio-group[^>]*name="health"[^>]*class="choice"/);
  const fields = ["name", "code", "category", "nextFocus", "stack", "targetDate", "blocker"];
  expect(fields.filter((f) => !dialog.includes(`name="${f}"`))).toEqual([]);
});

test("the จดโน้ต and ตรวจแผน dialogs ship their new parts", async () => {
  board = await startTestBoard();

  const { bundle } = await pageBundle(board);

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

test("the ตรวจแผน dialog and the plan sheet say which รอบ the plan is in", async () => {
  board = await startTestBoard();

  const { bundle } = await pageBundle(board);

  // Both places draw the label from the plan's `round` field.
  expect({ label: bundle.includes("รอบที่ "), field: /\.round\b/.test(bundle) }).toEqual({ label: true, field: true });
});
