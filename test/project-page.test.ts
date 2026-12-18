import { afterEach, expect, test } from "bun:test";
import { pageBundle, startTestBoard, type TestBoard } from "./helpers.ts";

/**
 * The ระบบ page (redesign ticket 07) is drawn in the browser, so this checks
 * that the served bundle carries its side column, including the Git box: each
 * Ticket in flight with its branch and PR, as the page had before the redesign.
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

test("the ระบบ page keeps a Git box with branch and PR per Ticket in flight", async () => {
  board = await startTestBoard();

  const { bundle } = await pageBundle(board);

  const words = ["Milestones", "รอคุณในระบบนี้", "data-git-box", "ยังไม่รายงาน branch", "ไม่มี Ticket ที่กำลังทำหรือรอรีวิว PR"];
  expect(words.filter((w) => !bundle.includes(w))).toEqual([]);
});
