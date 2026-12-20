import { afterEach, describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { startTestBoard, type TestBoard } from "./helpers.ts";

/**
 * Sprint Board 01 — scripts/rollback-sprint-fields.ts takes the board's database back to
 * before the Sprint Board migration, keeping a backup. Runs only on the test board's temp file.
 */

let board: TestBoard;

afterEach(async () => {
  await board?.stop();
});

const SCRIPT = join(import.meta.dir, "..", "scripts", "rollback-sprint-fields.ts");

function rollback(...args: string[]) {
  const run = Bun.spawnSync(["bun", SCRIPT, ...args], { stdout: "pipe", stderr: "pipe" });
  return { code: run.exitCode, out: run.stdout.toString() + run.stderr.toString() };
}

const columns = (db: Database) => (db.query("PRAGMA table_info(tickets)").all() as { name: string }[]).map((c) => c.name);
const tables = (db: Database) => (db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name);
const version = (db: Database) => (db.query("PRAGMA user_version").get() as { user_version: number }).user_version;

describe("rollback-sprint-fields", () => {
  test("backs up the file, drops the Sprint Board schema, and the board migrates it again on start", async () => {
    board = await startTestBoard();
    await board.post("/api/projects", { code: "POS", name: "POS" });
    const sprint = (await (await board.post("/api/sprints", { start: "2026-12-21", end: "2026-12-27" })).json()).sprint;
    await board.post("/api/projects/POS/tickets", { title: "งาน", sprint: sprint.id, type: "Bug", uatRelease: "uat-2026.12.20-1" });

    let result = { code: -1 as number | null, out: "" };
    await board.restart({
      down: async () => {
        const before = new Database(board.dbPath);
        const from = version(before);
        before.close();

        result = rollback(board.dbPath);

        const db = new Database(board.dbPath);
        expect(version(db)).toBe(from - 1);
        expect(tables(db)).not.toContain("sprints");
        for (const c of ["sprint_id", "uat_release", "prod_release", "severity", "type"]) expect(columns(db)).not.toContain(c);
        expect((db.query("SELECT ref, title FROM tickets").all())).toEqual([{ ref: "POS-1", title: "งาน" }]);
        db.close();

        const backups = readdirSync(dirname(board.dbPath)).filter((f) => f.includes("before-sprint-rollback"));
        expect(backups).toHaveLength(1);
        const backup = new Database(join(dirname(board.dbPath), backups[0]!));
        expect(version(backup)).toBe(from);
        expect(backup.query("SELECT type, uat_release FROM tickets").get()).toEqual({ type: "Bug", uat_release: "uat-2026.12.20-1" });
        backup.close();
      },
    });
    expect(result.code).toBe(0);
    expect(result.out).toContain("before-sprint-rollback");

    const { ticket } = await (await board.get("/api/tickets/POS-1")).json();
    expect(ticket).toMatchObject({ ref: "POS-1", sprint: null, type: null, uatRelease: null });
    expect((await (await board.get("/api/sprints")).json()).sprints).toEqual([]);
  });

  test("refuses without a path, on a missing file, and on a database not at the Sprint Board version", async () => {
    board = await startTestBoard();
    expect(rollback().code).not.toBe(0);
    expect(rollback(join(dirname(board.dbPath), "nope.sqlite")).code).not.toBe(0);

    await board.restart({
      down: async () => {
        expect(rollback(board.dbPath).code).toBe(0);
        const second = rollback(board.dbPath);
        expect(second.code).not.toBe(0);
        expect(readdirSync(dirname(board.dbPath)).filter((f) => f.includes("before-sprint-rollback"))).toHaveLength(1);
        expect(existsSync(board.dbPath)).toBe(true);
      },
    });
  });
});
