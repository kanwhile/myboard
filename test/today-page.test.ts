import { afterEach, expect, test } from "bun:test";
import { pageBundle, startTestBoard, type TestBoard } from "./helpers.ts";

/**
 * หน้า "วันนี้" (redesign ticket 04): the page is drawn in the browser from
 * data it already loads, so this checks that the served bundle carries the
 * brief — its sentences, its four sections and their links onward.
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});


test("the วันนี้ page ships its sentences for a busy day and a quiet one", async () => {
  board = await startTestBoard();

  const { bundle } = await pageBundle(board);

  const words = [
    "วันนี้ยังเงียบ — ไม่มีอะไรรอคุณ",
    "ไม่มีอะไรรอคุณ — Agent ทำงานต่อได้หมด",
    "หยุดรอ",
    "เคลียร์เรื่องนี้ก่อน",
    "นิ่งมา",
  ];
  expect(words.filter((w) => !bundle.includes(w))).toEqual([]);
});

test("the วันนี้ page has its four sections, each with a way onward", async () => {
  board = await startTestBoard();

  const { bundle } = await pageBundle(board);

  const hooks = [
    "today-todos",
    "today-agents",
    "today-recent",
    "Agent ตอนนี้",
    "ความเคลื่อนไหวทั้งหมด",
    "ดูทุกมุมมอง",
    "#/inbox?todo=",
    "#/inbox?plan=",
  ];
  expect(hooks.filter((h) => !bundle.includes(h))).toEqual([]);
});
