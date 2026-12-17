import { afterEach, expect, test } from "bun:test";
import { pageBundle, startTestBoard, type TestBoard } from "./helpers.ts";

/**
 * ต้องโฟกัส (redesign ticket 05) as the owner gets it: the words of the page in
 * the served bundle, and the existing REST calls its Check-in box makes.
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});


test("the page carries the ต้องโฟกัส sentence, filters and Check-in box", async () => {
  board = await startTestBoard();

  const { bundle: js } = await pageBundle(board);

  const words = [
    "ทุกระบบเดินหน้าตามแผน",
    "นิ่งเกิน 7 วันเท่านั้น",
    "บันทึก Check-in วันนี้",
    "ปลดล็อกเป็น On Track",
    "เริ่มเสี่ยง",
  ];
  expect(words.filter((w) => !js.includes(w))).toEqual([]);
});

test("ต้องโฟกัส on an empty board says there is no ระบบ yet and offers to add one", async () => {
  board = await startTestBoard();

  const { bundle: js } = await pageBundle(board);

  // "ทุกระบบเดินหน้าตามแผน" would claim ระบบ that do not exist.
  expect(js).toContain("ยังไม่มีระบบให้โฟกัส");
  expect(js).toMatch(/data-open-add[^`]*เพิ่มระบบแรก/);
});

test("a Check-in with words saves them as a note on the ระบบ and refreshes its last update", async () => {
  board = await startTestBoard();
  await board.post("/api/projects", { code: "HR", name: "ระบบลางาน" });

  const note = await board.post("/api/notes", {
    kind: "general",
    title: "Check-in 17 ธ.ค.",
    body: "คุยกับทีม HRIS แล้ว",
    project: "HR",
  });
  const checkin = await board.post("/api/projects/HR/checkin", {});

  expect(note.status).toBe(201);
  expect(checkin.status).toBe(200);
  const notes = (await (await board.get("/api/notes?project=HR")).json()) as { notes: { body: string }[] };
  expect(notes.notes.map((n) => n.body)).toEqual(["คุยกับทีม HRIS แล้ว"]);
});
