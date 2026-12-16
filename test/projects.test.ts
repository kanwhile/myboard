import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

describe("ระบบ (Project) over REST", () => {
  test("a created ระบบ can be read back by its code", async () => {
    board = await startTestBoard();

    const created = await board.post("/api/projects", {
      code: "INV-POS",
      name: "ระบบจัดการคลังสินค้า & POS v2",
      category: "Core Operations",
      phase: "In Development",
      health: "On Track",
      nextFocus: "เชื่อมเครื่องสแกนบาร์โค้ด",
      stack: ["Next.js", "Go"],
      targetDate: "2027-01-20",
    });
    expect(created.status).toBe(201);

    const res = await board.get("/api/projects/INV-POS");
    expect(res.status).toBe(200);
    const { project } = await res.json();
    expect(project).toMatchObject({
      code: "INV-POS",
      name: "ระบบจัดการคลังสินค้า & POS v2",
      category: "Core Operations",
      phase: "In Development",
      health: "On Track",
      nextFocus: "เชื่อมเครื่องสแกนบาร์โค้ด",
      blocker: "",
      stack: ["Next.js", "Go"],
      targetDate: "2027-01-20",
    });
  });

  test("creating a ระบบ with a code that already exists is rejected", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "PAY-GW", name: "Central Payment Gateway" });

    const dup = await board.post("/api/projects", { code: "pay-gw", name: "Another gateway" });

    expect(dup.status).toBe(409);
    const { projects } = await (await board.get("/api/projects")).json();
    expect(projects.map((p: { name: string }) => p.name)).toEqual(["Central Payment Gateway"]);
  });

  test("editing a ระบบ changes only the given fields and refreshes its last update", async () => {
    let clock = new Date("2026-12-01T09:00:00Z");
    board = await startTestBoard({ now: () => clock });
    await board.post("/api/projects", {
      code: "HR-TIME",
      name: "ระบบลงเวลา",
      category: "Internal HR",
      phase: "Testing / UAT",
      links: { repo: "github.com/team/hr-time" },
    });

    clock = new Date("2026-12-05T09:00:00Z");
    const res = await board.patch("/api/projects/HR-TIME", {
      health: "At Risk",
      blocker: "รอฝ่าย HR ยืนยันเคสกะดึก",
      links: { staging: "uat-hr.internal" },
      stack: ["Vue 3", "MySQL"],
      startDate: "2026-10-25",
      targetDate: "2026-12-28",
    });

    expect(res.status).toBe(200);
    const { project } = await (await board.get("/api/projects/HR-TIME")).json();
    expect(project).toMatchObject({
      name: "ระบบลงเวลา",
      category: "Internal HR",
      phase: "Testing / UAT",
      health: "At Risk",
      blocker: "รอฝ่าย HR ยืนยันเคสกะดึก",
      links: { repo: "github.com/team/hr-time", staging: "uat-hr.internal", prod: "" },
      stack: ["Vue 3", "MySQL"],
      startDate: "2026-10-25",
      targetDate: "2026-12-28",
      updatedAt: "2026-12-05T09:00:00.000Z",
    });
  });

  test("editing or reading a ระบบ that does not exist is a 404", async () => {
    board = await startTestBoard();

    expect((await board.get("/api/projects/NOPE")).status).toBe(404);
    expect((await board.patch("/api/projects/NOPE", { name: "x" })).status).toBe(404);
  });

  test("a ระบบ's code cannot be changed by editing", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "BI-DASH", name: "Analytics" });

    const res = await board.patch("/api/projects/BI-DASH", { code: "BI-2" });

    expect(res.status).toBe(400);
    expect((await board.get("/api/projects/BI-DASH")).status).toBe(200);
  });

  test("a ระบบ that was added is still there after the server restarts", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "DOC-AI", name: "ค้นหาเอกสารด้วย AI" });

    await board.restart();

    const { projects } = await (await board.get("/api/projects")).json();
    expect(projects).toHaveLength(1);
    expect(projects[0]).toMatchObject({ code: "DOC-AI", name: "ค้นหาเอกสารด้วย AI" });
  });

  test("a ระบบ is stale after 7 days without updates, except when Live or On Hold", async () => {
    let clock = new Date("2026-11-16T12:00:00Z");
    board = await startTestBoard({ now: () => clock });
    await board.post("/api/projects", { code: "LIVE", name: "c", phase: "Deployed / Live" });
    await board.post("/api/projects", { code: "HOLD", name: "d", phase: "Maintenance / On Hold" });
    clock = new Date("2026-12-07T12:00:00Z");
    await board.post("/api/projects", { code: "OLD", name: "b", phase: "In Development" });
    clock = new Date("2026-12-10T12:00:00Z");
    await board.post("/api/projects", { code: "FRESH", name: "a", phase: "In Development" });

    clock = new Date("2026-12-16T12:00:00Z");
    const { projects } = await (await board.get("/api/projects")).json();
    const byCode = Object.fromEntries(projects.map((p: any) => [p.code, p]));

    expect(byCode.FRESH).toMatchObject({ stale: false, daysSinceUpdate: 6 });
    expect(byCode.OLD).toMatchObject({ stale: true, daysSinceUpdate: 9 });
    expect(byCode.LIVE.stale).toBe(false);
    expect(byCode.HOLD.stale).toBe(false);
  });

  test("a ระบบ's last update cannot be set by the client", async () => {
    const clock = new Date("2026-12-16T12:00:00Z");
    board = await startTestBoard({ now: () => clock });

    await board.post("/api/projects", { code: "X-3", name: "x", updatedAt: "2020-01-01T00:00:00Z" });
    const { project } = await (await board.get("/api/projects/X-3")).json();
    expect(project.updatedAt).toBe("2026-12-16T12:00:00.000Z");

    expect((await board.patch("/api/projects/X-3", { updatedAt: "2020-01-01T00:00:00Z" })).status).toBe(400);
  });

  test("a code that is malformed or longer than 16 characters is rejected", async () => {
    board = await startTestBoard();

    expect((await board.post("/api/projects", { code: "BAD CODE", name: "x" })).status).toBe(400);
    expect((await board.post("/api/projects", { code: "ABCDEFGHIJ-KLMNOP", name: "x" })).status).toBe(400);
    expect((await board.post("/api/projects", { code: "ABCDEFGHIJ-KLMNO", name: "x" })).status).toBe(201);
  });

  test("invalid phase or health is rejected", async () => {
    board = await startTestBoard();

    const bad = await board.post("/api/projects", { code: "X-1", name: "x", phase: "Shipping" });
    expect(bad.status).toBe(400);

    await board.post("/api/projects", { code: "X-2", name: "x" });
    expect((await board.patch("/api/projects/X-2", { health: "Fine" })).status).toBe(400);
  });
});
