import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool, connectAgent } from "./agent-helpers.ts";

/**
 * Ticket 11 — `kind: devboard` in a repo's `.claude/task-queue.md`.
 * The board hands out a sample config that matches the skill docs
 * (task-queue-skills `trackers.md` § devboard), and the values in that sample
 * are enough to drive the five tracker actions over MCP.
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function addProject(code: string, extra: Record<string, unknown> = {}) {
  const res = await board.post("/api/projects", { code, name: `ระบบ ${code}`, ...extra });
  expect(res.status).toBe(201);
}

async function sampleConfig(query = "") {
  const res = await board.get(`/api/task-queue.md${query}`);
  return { status: res.status, type: res.headers.get("content-type") ?? "", text: await res.text() };
}

/** The lines under `## <heading>` up to the next heading, blank lines and comments left out. */
function section(text: string, heading: string): string[] {
  const lines = text.split("\n");
  const start = lines.indexOf(`## ${heading}`);
  if (start === -1) return [];
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    if (line.trim() && !line.startsWith("<!--")) out.push(line.trim());
  }
  return out;
}

/** `key: value` lines of a section as a map. */
function values(lines: string[]): Record<string, string> {
  return Object.fromEntries(
    lines.flatMap((l) => {
      const m = l.match(/^([^:]+):\s*(.*)$/);
      return m ? [[m[1]!.trim(), m[2]!.trim()]] : [];
    }),
  );
}

describe("sample .claude/task-queue.md", () => {
  test("names the ระบบ, the MCP server and the repo, with Ticket statuses as the status names", async () => {
    board = await startTestBoard();
    await addProject("INV-POS", { links: { repo: "github.com/team/inv-pos" } });

    const sample = await sampleConfig("?project=INV-POS");

    expect(sample.status).toBe(200);
    expect(sample.type).toContain("text/markdown");
    expect(section(sample.text, "tracker")).toEqual([
      "kind: devboard",
      "mcp: devboard",
      "project: INV-POS",
      "repo: team/inv-pos",
    ]);
    expect(section(sample.text, "สถานะ")).toEqual([
      "queued: queued",
      "in-progress: in-progress",
      "in-review: in-review",
      "unclear: unclear",
    ]);
  });

  test("without a ระบบ it shows placeholders; an unknown ระบบ is not found", async () => {
    board = await startTestBoard();

    const blank = await sampleConfig();
    expect(blank.status).toBe(200);
    expect(values(section(blank.text, "tracker"))).toEqual({
      kind: "devboard",
      mcp: "devboard",
      project: "<รหัสระบบ เช่น INV-POS>",
      repo: "<owner/name>",
    });

    expect((await sampleConfig("?project=NOPE")).status).toBe(404);
  });

  test("a ระบบ without a GitHub repo link leaves repo as a placeholder", async () => {
    board = await startTestBoard();
    await addProject("HR");

    expect(values(section((await sampleConfig("?project=hr")).text, "tracker"))).toMatchObject({
      project: "HR",
      repo: "<owner/name>",
    });
  });
});

describe("the five actions with the sample's values", () => {
  test("a Ticket goes queued → in-progress → in-review → done, and ## รอเจ้าของตัดสิน → unclear → queued", async () => {
    board = await startTestBoard();
    await addProject("INV-POS", { links: { repo: "github.com/team/inv-pos" } });
    const { token } = await connectAgent(board, { name: "pick-task" });
    const tracker = values(section((await sampleConfig("?project=INV-POS")).text, "tracker"));
    const status = values(section((await sampleConfig("?project=INV-POS")).text, "สถานะ"));
    const tool = async (name: string, args: Record<string, unknown>) => {
      const result = await callTool(board, token, name, args);
      if (result.isError) throw new Error(`${name}: ${result.content[0]?.text}`);
      return result.structuredContent;
    };

    for (const title of ["เชื่อมเครื่องสแกน", "พิมพ์ใบเสร็จ"]) {
      const res = await board.post(`/api/projects/${tracker.project}/tickets`, { title, ac: ["ทำงานได้"], status: "queued" });
      expect(res.status).toBe(201);
    }

    // อ่านคิว → อ่านการ์ด → เปลี่ยนสถานะ
    const { cards } = await tool("list_cards", { status: status.queued, project: tracker.project });
    const ref = cards[0].ref as string;
    expect(ref).toMatch(new RegExp(`^${tracker.project}-\\d+$`));
    const { card, project } = await tool("get_card", { ref });
    expect(card.ac.length).toBeGreaterThan(0);
    expect(project.repo).toBe("github.com/team/inv-pos");
    await tool("set_card_status", { ref, status: status["in-progress"] });

    // เขียนกลับ: ## รอเจ้าของตัดสิน → unclear → the owner answers → queued
    const asked = await tool("append_card_section", {
      ref,
      heading: "## รอเจ้าของตัดสิน",
      body: "สแกนซ้ำให้ทำอย่างไร\nก. เพิ่มจำนวน\nข. เตือนก่อน (แนะนำ)",
    });
    expect(asked.card.status).toBe(status.unclear);
    await tool("set_card_status", { ref, status: status.unclear }); // pick-task may set it too: a no-op
    expect((await board.post(`/api/requests/${asked.request.id}/resolve`, { option: 1 })).status).toBe(200);
    expect((await tool("get_card_pr", { ref })).status).toBe(status.queued);

    // Picked again: PR opened, in review, the owner approves → done
    await tool("set_card_status", { ref, status: status["in-progress"] });
    expect((await tool("get_card", { ref })).card.sections.map((s: any) => s.heading)).toContain("คำตอบเจ้าของ");
    await tool("set_card_pr", { ref, number: 7, state: "OPEN", url: "https://github.com/team/inv-pos/pull/7" });
    await tool("set_card_status", { ref, status: status["in-review"] });
    expect(await tool("get_card_pr", { ref })).toEqual({
      ref,
      status: status["in-review"],
      pr: { number: 7, state: "OPEN", url: "https://github.com/team/inv-pos/pull/7" },
      ci: null,
    });

    const review = ((await (await board.get("/api/requests?status=open")).json()).requests as any[]).find(
      (r) => r.ticket === ref && r.type === "approve",
    );
    expect((await board.post(`/api/requests/${review.id}/resolve`, {})).status).toBe(200);
    expect(await tool("get_card_pr", { ref })).toMatchObject({ status: "done", pr: { state: "MERGED" } });
  });
});
