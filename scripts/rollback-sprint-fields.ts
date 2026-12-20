/**
 * Undo the Sprint Board migration on a board database.
 *
 *   bun scripts/rollback-sprint-fields.ts <path to board.sqlite>
 *
 * Stop the board first. The script refuses unless the file is at exactly the Sprint
 * Board schema version (SPRINT_FIELDS_VERSION in src/db.ts): a later migration would
 * be left half undone. It then:
 *
 * 1. writes a full copy to `<file>.before-sprint-rollback-<time>.sqlite` next to it,
 * 2. drops tickets.sprint_id, uat_release, prod_release, severity, type and the sprints table,
 * 3. sets `PRAGMA user_version` one lower.
 *
 * Starting a board of this version on the file runs the migration again, with every
 * field empty. To get the data back, stop the board and put the backup in place of the file.
 */
import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { SPRINT_FIELDS_VERSION } from "../src/db.ts";

const COLUMNS = ["sprint_id", "uat_release", "prod_release", "severity", "type"];

export function rollbackSprintFields(dbPath: string, now = new Date()): { backup: string } {
  if (!existsSync(dbPath)) throw new Error(`ไม่พบไฟล์ ${dbPath}`);
  const db = new Database(dbPath, { strict: true });
  try {
    const { user_version } = db.query("PRAGMA user_version").get() as { user_version: number };
    if (user_version !== SPRINT_FIELDS_VERSION) {
      throw new Error(
        `ฐานข้อมูลอยู่ที่ schema ${user_version} — ย้อนได้เฉพาะ schema ${SPRINT_FIELDS_VERSION} (Sprint Board) ไม่ได้แตะไฟล์`,
      );
    }
    const backup = `${dbPath}.before-sprint-rollback-${now.toISOString().replace(/[:.]/g, "-")}.sqlite`;
    if (existsSync(backup)) throw new Error(`มีไฟล์ ${backup} อยู่แล้ว`);
    // A consistent copy, including anything still in the WAL.
    db.run(`VACUUM INTO '${backup.replaceAll("'", "''")}'`);
    db.transaction(() => {
      for (const column of COLUMNS) db.run(`ALTER TABLE tickets DROP COLUMN ${column}`);
      db.run("DROP TABLE sprints");
      db.run(`PRAGMA user_version = ${SPRINT_FIELDS_VERSION - 1}`);
    })();
    return { backup };
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  const arg = process.argv[2];
  if (!arg) {
    console.error("usage: bun scripts/rollback-sprint-fields.ts <path to board.sqlite>  (stop the board first)");
    process.exit(2);
  }
  try {
    const { backup } = rollbackSprintFields(resolve(arg));
    console.log(`ย้อน Sprint Board แล้ว — สำรองไว้ที่ ${backup}`);
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}
