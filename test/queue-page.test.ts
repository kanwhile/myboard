import { afterEach, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";

/**
 * คิว (redesign ticket 08) as the owner gets it: the words of the page in the
 * served bundle. The data comes from the existing `GET /api/queue`.
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function bundle(): Promise<string> {
  const html = await (await board.get("/")).text();
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]!);
  const bodies = await Promise.all(scripts.map(async (s) => (await board.get(new URL(s, board.url).pathname)).text()));
  return bodies.join("\n");
}

test("the page carries the คิว sentence, its three groups and the side bar", async () => {
  board = await startTestBoard();

  const js = await bundle();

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
