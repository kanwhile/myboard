import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

const DAY = 24 * 60 * 60 * 1000;

async function codes(path: string) {
  const res = await board.get(path);
  expect(res.status).toBe(200);
  return ((await res.json()).projects as { code: string }[]).map((p) => p.code);
}

describe("Searching and filtering ระบบ", () => {
  test("search matches name, code or Blocker text, ignoring case", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "PAY-GW", name: "Central Payment Gateway" });
    await board.post("/api/projects", { code: "HR-TIME", name: "ระบบลงเวลา", blocker: "รอ API ของธนาคาร" });
    await board.post("/api/projects", { code: "BI-DASH", name: "Analytics" });

    expect(await codes("/api/projects?q=payment")).toEqual(["PAY-GW"]);
    expect(await codes("/api/projects?q=hr-t")).toEqual(["HR-TIME"]);
    expect(await codes(`/api/projects?q=${encodeURIComponent("ธนาคาร")}`)).toEqual(["HR-TIME"]);
    expect(await codes("/api/projects?q=nothing")).toEqual([]);
  });

  test("filters by phase, health and นิ่งเกิน 7 วัน combine", async () => {
    let clock = Date.parse("2026-12-01T09:00:00Z");
    board = await startTestBoard({ now: () => new Date(clock) });
    await board.post("/api/projects", { code: "OLD-DEV", name: "a", phase: "In Development", health: "At Risk" });
    await board.post("/api/projects", { code: "OLD-LIVE", name: "b", phase: "Deployed / Live" });
    clock += 8 * DAY;
    await board.post("/api/projects", { code: "NEW-DEV", name: "c", phase: "In Development" });
    await board.post("/api/projects", { code: "NEW-UAT", name: "d", phase: "Testing / UAT", health: "At Risk" });

    const phase = encodeURIComponent("In Development");
    expect(await codes(`/api/projects?phase=${phase}`)).toEqual(["OLD-DEV", "NEW-DEV"]);
    expect(await codes(`/api/projects?health=${encodeURIComponent("At Risk")}`)).toEqual(["OLD-DEV", "NEW-UAT"]);
    expect(await codes("/api/projects?stale=1")).toEqual(["OLD-DEV"]);
    expect(await codes(`/api/projects?phase=${phase}&stale=0`)).toEqual(["OLD-DEV", "NEW-DEV"]);
    expect(await codes(`/api/projects?phase=&health=&q=`)).toHaveLength(4);
  });

  test("an unknown phase or health filter is rejected", async () => {
    board = await startTestBoard();

    expect((await board.get("/api/projects?phase=Shipping")).status).toBe(400);
    expect((await board.get("/api/projects?health=Fine")).status).toBe(400);
  });
});
