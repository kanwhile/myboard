import { afterEach, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";

/**
 * หน้า "วันนี้" (redesign ticket 04): the page is drawn in the browser from
 * data it already loads, so this checks that the served bundle carries the
 * brief — its sentences, its four sections and their links onward.
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function pageBundle(): Promise<string> {
  const html = await (await board.get("/")).text();
  const urls = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map((m) => m[1]!);
  const bodies = await Promise.all(urls.map(async (u) => (await board.get(new URL(u, board.url).pathname)).text()));
  return bodies.join("\n");
}

test("the วันนี้ page ships its sentences for a busy day and a quiet one", async () => {
  board = await startTestBoard();

  const bundle = await pageBundle();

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

  const bundle = await pageBundle();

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
