import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

/**
 * Schema migrations, applied in order. The index + 1 is the schema version
 * stored in `PRAGMA user_version`. Append only — never edit a shipped entry.
 */
const MIGRATIONS: string[] = [
  `CREATE TABLE projects (
     id          INTEGER PRIMARY KEY,
     code        TEXT NOT NULL UNIQUE,
     name        TEXT NOT NULL,
     category    TEXT NOT NULL DEFAULT '',
     phase       TEXT NOT NULL,
     health      TEXT NOT NULL,
     next_focus  TEXT NOT NULL DEFAULT '',
     blocker     TEXT NOT NULL DEFAULT '',
     stack       TEXT NOT NULL DEFAULT '[]',
     links       TEXT NOT NULL DEFAULT '{}',
     start_date  TEXT,
     target_date TEXT,
     created_at  TEXT NOT NULL,
     updated_at  TEXT NOT NULL
   )`,
];

export function openDatabase(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true, strict: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA foreign_keys = ON");
  migrate(db);
  return db;
}

function migrate(db: Database) {
  const row = db.query("PRAGMA user_version").get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.run(MIGRATIONS[v]!);
      db.run(`PRAGMA user_version = ${v + 1}`);
    })();
  }
}
