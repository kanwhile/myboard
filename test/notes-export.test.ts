import { afterEach, describe, expect, test } from "bun:test";
import { startTestBoard, type TestBoard } from "./helpers.ts";

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

async function addNote(body: Record<string, unknown>) {
  const res = await board.post("/api/notes", body);
  expect(res.status).toBe(201);
  return (await res.json()).note;
}

/** Unpack the export into `path → text`. */
async function unpack(res: Response): Promise<Map<string, string>> {
  const archive = new Bun.Archive(new Uint8Array(await res.arrayBuffer()));
  const out = new Map<string, string>();
  for (const [path, file] of await archive.files()) out.set(path, await file.text());
  return out;
}

/** Split a markdown file into its front matter (each value read as JSON) and body. */
function parse(text: string): { meta: Record<string, unknown>; body: string } {
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!m) throw new Error(`no front matter in:\n${text}`);
  const meta: Record<string, unknown> = {};
  for (const line of m[1]!.split("\n")) {
    const i = line.indexOf(": ");
    meta[line.slice(0, i)] = JSON.parse(line.slice(i + 2));
  }
  return { meta, body: m[2]! };
}

describe("export โน้ต", () => {
  test("every note, archived too, becomes one markdown file per kind folder with front matter", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "PAY-GW", name: "Payment Gateway" });
    await board.post("/api/projects/PAY-GW/tickets", { title: "webhook ธนาคาร" }); // PAY-GW-1

    const decision = await addNote({
      kind: "decision",
      title: "ใช้ SQLite: แทน Postgres?",
      body: "ตัดสินใจใช้ **SQLite**\n\n---\nเพราะรันในเครื่อง",
      tags: ["db", "adr"],
      ticket: "PAY-GW-1",
    });
    const idea = await addNote({ kind: "idea", title: "ทำ dark mode", body: "" });
    const archived = await addNote({ kind: "general", title: "เรื่องเก่า", body: "เก็บแล้ว" });
    await board.patch(`/api/notes/${archived.id}`, { archived: true });

    const res = await board.get("/api/notes/export");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/gzip");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="notes-\d{4}-\d{2}-\d{2}\.tar\.gz"$/);

    const files = await unpack(res);
    const paths = [...files.keys()].sort();
    expect(paths).toEqual([
      expect.stringMatching(new RegExp(`^notes/decision/${decision.id}-ใช้-SQLite-แทน-Postgres\\.md$`)),
      `notes/general/${archived.id}-เรื่องเก่า.md`,
      `notes/idea/${idea.id}-ทำ-dark-mode.md`,
    ]);

    const d = parse(files.get(paths[0]!)!);
    expect(d.meta).toEqual({
      id: decision.id,
      title: "ใช้ SQLite: แทน Postgres?",
      kind: "decision",
      project: "PAY-GW",
      ticket: "PAY-GW-1",
      tags: ["db", "adr"],
      visibility: "agents",
      author: "owner",
      pinned: false,
      reviewed: decision.reviewedAt,
      archived: null,
      source: null,
      created: decision.createdAt,
      updated: decision.updatedAt,
    });
    expect(d.body).toBe("# ใช้ SQLite: แทน Postgres?\n\nตัดสินใจใช้ **SQLite**\n\n---\nเพราะรันในเครื่อง\n");

    const a = parse(files.get(`notes/general/${archived.id}-เรื่องเก่า.md`)!);
    expect(a.meta).toMatchObject({ kind: "general", project: null, visibility: "owner-only" });
    expect(a.meta.archived).toBeString();
  });

  test("file names are safe and never collide", async () => {
    board = await startTestBoard();
    const first = await addNote({ kind: "lesson", title: "../../etc/passwd" });
    const second = await addNote({ kind: "lesson", title: "../../etc/passwd" });
    const odd = await addNote({ kind: "lesson", title: 'a\\b<c>|d*"e' + "ก".repeat(150) });
    const blank = await addNote({ kind: "lesson", title: "///" });

    const paths = [...(await unpack(await board.get("/api/notes/export"))).keys()];
    expect(paths).toHaveLength(4);
    expect(new Set(paths).size).toBe(4);
    for (const p of paths) {
      expect(p).toMatch(/^notes\/lesson\/[^/\\<>:"|?*\x00-\x1f]+\.md$/);
      expect(p).not.toContain("..");
      expect([...p.split("/")[2]!].length).toBeLessThanOrEqual(90);
    }
    expect(paths).toContain(`notes/lesson/${first.id}-etc-passwd.md`);
    expect(paths).toContain(`notes/lesson/${second.id}-etc-passwd.md`);
    expect(paths).toContain(`notes/lesson/${blank.id}.md`);
    expect(paths.some((p) => p.startsWith(`notes/lesson/${odd.id}-a-b-c-d-e`))).toBe(true);
  });

  test("an empty board exports an empty archive", async () => {
    board = await startTestBoard();
    const res = await board.get("/api/notes/export");
    expect(res.status).toBe(200);
    expect((await unpack(res)).size).toBe(0);
  });
});
