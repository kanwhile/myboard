import { afterEach, expect, test } from "bun:test";
import { pageBundle, startTestBoard, type TestBoard } from "./helpers.ts";

/**
 * หน้า Sprint (Sprint Board 02) as the owner gets it: the words of the page in
 * the served bundle, and the add-Ticket choice between Backlog and Ready.
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

test("the page carries the four Sprint views, Sprint management and the drawer's new fields", async () => {
  board = await startTestBoard();

  const { bundle: js } = await pageBundle(board);

  const words = [
    "Sprint Board",
    "Current Sprint",
    "UAT Release",
    "Agent Queue",
    "Backlog",
    "Ready",
    "ดูทั้งหมด",
    "สร้าง Sprint",
    "ปิด Sprint",
    "ถอดออกจาก Sprint",
    "ย้ายไปรอบ…",
    "ไม่มี Assignee",
    "รอบใหม่วันนี้",
    "รอบ Prod",
    "Severity",
  ];
  expect(words.filter((w) => !js.includes(w))).toEqual([]);
  // The drawer calls who the Ticket is given to "Assignee".
  expect(js).not.toContain('label="ผู้ทำ"');
});

test("adding a Ticket to Backlog keeps it a draft; Ready queues it", async () => {
  board = await startTestBoard();
  expect((await board.post("/api/projects", { code: "POS", name: "ระบบ POS" })).status).toBe(201);

  const backlog = await board.post("/api/projects/POS/tickets", { title: "เก็บไว้ก่อน", status: "draft" });
  const ready = await board.post("/api/projects/POS/tickets", { title: "ทำเลย", status: "queued" });

  expect((await backlog.json()).ticket.status).toBe("draft");
  expect((await ready.json()).ticket.status).toBe("queued");
  const { tickets } = await (await board.get("/api/tickets?project=POS")).json();
  expect(tickets.map((t: { status: string }) => t.status).sort()).toEqual(["draft", "queued"]);
});
