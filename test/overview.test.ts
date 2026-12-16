import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { openEventStream, type EventStream, type SseMessage } from "./sse-helpers.ts";

let board: TestBoard;
let stream: EventStream | undefined;

afterEach(async () => {
  stream?.close();
  stream = undefined;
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

async function attention(query = "") {
  const res = await board.get(`/api/attention${query}`);
  expect(res.status).toBe(200);
  return (await res.json()).projects as { code: string; reasons: string[] }[];
}

async function activityTexts(code: string) {
  const { activity } = await (await board.get(`/api/activity?project=${code}`)).json();
  return (activity as { text: string }[]).map((a) => a.text);
}

describe("Attention quick actions", () => {
  test("Check-in วันนี้ refreshes the last update, takes the ระบบ off Attention and logs Activity", async () => {
    let clock = Date.parse("2026-12-01T09:00:00Z");
    board = await startTestBoard({ now: () => new Date(clock) });
    await board.post("/api/projects", { code: "OLD", name: "Old", phase: "In Development" });
    clock += 9 * DAY;
    expect(await attention()).toEqual([expect.objectContaining({ code: "OLD", reasons: ["นิ่ง 9 วัน"] })]);

    const res = await board.post("/api/projects/OLD/checkin", {});

    expect(res.status).toBe(200);
    expect((await res.json()).project).toMatchObject({
      code: "OLD",
      daysSinceUpdate: 0,
      stale: false,
      updatedAt: new Date(clock).toISOString(),
    });
    expect(await attention()).toEqual([]);
    expect(await activityTexts("OLD")).toContain("บันทึก Check-in วันนี้");
  });

  test("ปลดล็อก clears the Blocker, sets On Track, refreshes the last update and logs Activity", async () => {
    let clock = Date.parse("2026-12-01T09:00:00Z");
    board = await startTestBoard({ now: () => new Date(clock) });
    await board.post("/api/projects", {
      code: "STUCK",
      name: "Stuck",
      phase: "In Development",
      health: "Blocked",
      blocker: "รอ VPN",
    });
    clock += 8 * DAY;

    const res = await board.post("/api/projects/STUCK/unblock", {});

    expect(res.status).toBe(200);
    expect((await res.json()).project).toMatchObject({ health: "On Track", blocker: "", stale: false });
    expect(await attention()).toEqual([]);
    expect(await activityTexts("STUCK")).toContain("ปลดล็อกเป็น On Track · เคลียร์ Blocker แล้ว");
  });

  test("Check-in and ปลดล็อก reach open pages live", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "STUCK", name: "Stuck", health: "Blocked", blocker: "x" });
    stream = await openEventStream(board);
    const updated = (m: SseMessage) => m.event === "change" && m.data?.type === "project.updated";

    await board.post("/api/projects/STUCK/checkin", {});
    expect((await stream.next(updated)).data).toMatchObject({ project: "STUCK", data: { health: "Blocked" } });

    await board.post("/api/projects/STUCK/unblock", {});
    expect((await stream.next(updated)).data).toMatchObject({ project: "STUCK", data: { health: "On Track" } });
  });

  test("Check-in or ปลดล็อก on a ระบบ that does not exist is a 404", async () => {
    board = await startTestBoard();
    expect((await board.post("/api/projects/NOPE/checkin", {})).status).toBe(404);
    expect((await board.post("/api/projects/NOPE/unblock", {})).status).toBe(404);
  });
});

describe("Attention with filters", () => {
  test("Attention takes the same search and filters as the ระบบ list", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "PAY-GW", name: "Payment", health: "Blocked", blocker: "รอ VPN" });
    await board.post("/api/projects", { code: "HR-TIME", name: "HR", health: "At Risk", phase: "Testing / UAT" });
    await board.post("/api/projects", { code: "FINE", name: "Fine" });

    expect((await attention()).map((p) => p.code)).toEqual(["PAY-GW", "HR-TIME"]);
    expect((await attention("?q=vpn")).map((p) => p.code)).toEqual(["PAY-GW"]);
    expect((await attention(`?phase=${encodeURIComponent("Testing / UAT")}`)).map((p) => p.code)).toEqual(["HR-TIME"]);
    expect((await board.get("/api/attention?health=Fine")).status).toBe(400);
  });
});

describe("Phase Pipeline", () => {
  test("moving a ระบบ to another phase is saved and logged in its Activity", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "PAY-GW", name: "Payment", phase: "Design / Architecture" });

    const res = await board.patch("/api/projects/PAY-GW", { phase: "In Development" });

    expect(res.status).toBe(200);
    expect(await codes(`/api/projects?phase=${encodeURIComponent("In Development")}`)).toEqual(["PAY-GW"]);
    expect(await activityTexts("PAY-GW")).toContain("เปลี่ยนเฟสเป็น In Development");
  });
});
