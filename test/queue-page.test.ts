import { afterEach, expect, test } from "bun:test";
import { pageBundle, startTestBoard, type TestBoard } from "./helpers.ts";

/**
 * คิว (redesign ticket 08) as the owner gets it: the words of the page in the
 * served bundle. The data comes from the existing `GET /api/queue`.
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});


test("the page carries the คิว sentence, its three groups and the side bar", async () => {
  board = await startTestBoard();

  const { bundle: js } = await pageBundle(board);

  const words = [
    "Agent ทำอยู่",
    "รอหยิบ",
    "เรียงตามลำดับที่จะหยิบ",
    "กำลังรัน",
    "PR ค้าง",
    "ให้ Agent ทำคิวต่อเอง",
    "รัน /run-task-queue",
    "หยุดเพราะโควตา",
    "คิวว่าง",
    "โหลดคิวไม่สำเร็จ",
  ];
  expect(words.filter((w) => !js.includes(w))).toEqual([]);
});

test("the คิว page leaves the one-run-per-ระบบ rule to the board", async () => {
  board = await startTestBoard();

  const { bundle: js } = await pageBundle(board);

  // The board answers รัน with its own reason (a toast); the page must not repeat the rule.
  expect(js).not.toContain("รันทีละงานต่อระบบ");
});
