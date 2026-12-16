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
  `CREATE TABLE agents (
     id             TEXT PRIMARY KEY,
     name           TEXT NOT NULL,
     kind           TEXT NOT NULL,
     role           TEXT NOT NULL,
     scope          TEXT NOT NULL,
     token_hash     TEXT NOT NULL UNIQUE,
     status         TEXT NOT NULL DEFAULT 'idle',
     project_code   TEXT,
     task           TEXT NOT NULL DEFAULT '',
     host           TEXT NOT NULL DEFAULT '',
     events         INTEGER NOT NULL DEFAULT 0,
     last_heartbeat TEXT,
     created_at     TEXT NOT NULL,
     revoked_at     TEXT
   );
   CREATE TABLE activity (
     id           INTEGER PRIMARY KEY,
     at           TEXT NOT NULL,
     project_code TEXT,
     actor        TEXT NOT NULL,
     agent_id     TEXT REFERENCES agents(id),
     text         TEXT NOT NULL
   );
   CREATE INDEX activity_by_project ON activity (project_code, id)`,
  // รอคุณ (Inbox). No column ever holds a secret value — see ticket 06.
  `CREATE TABLE requests (
     id             INTEGER PRIMARY KEY,
     type           TEXT NOT NULL,
     status         TEXT NOT NULL DEFAULT 'open',
     agent_id       TEXT REFERENCES agents(id),
     project_code   TEXT,
     ticket_ref     TEXT,
     title          TEXT NOT NULL,
     detail         TEXT NOT NULL DEFAULT '',
     where_json     TEXT NOT NULL DEFAULT '{}',
     options_json   TEXT NOT NULL DEFAULT '[]',
     checklist_json TEXT NOT NULL DEFAULT '[]',
     blocking       INTEGER NOT NULL DEFAULT 0,
     source         TEXT,
     answer         TEXT,
     created_at     TEXT NOT NULL,
     resolved_at    TEXT
   );
   CREATE INDEX requests_by_status ON requests (status, project_code)`,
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
