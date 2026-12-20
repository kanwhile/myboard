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
  // Ticket refs are `<code>-<n>`; n comes from this per-ระบบ counter so a ref is never reused.
  `ALTER TABLE projects ADD COLUMN ticket_seq INTEGER NOT NULL DEFAULT 0`,
  `CREATE TABLE tickets (
     id          INTEGER PRIMARY KEY,
     project_id  INTEGER NOT NULL REFERENCES projects(id),
     ref         TEXT NOT NULL UNIQUE,
     title       TEXT NOT NULL,
     detail      TEXT NOT NULL DEFAULT '',
     ac          TEXT NOT NULL DEFAULT '[]',
     priority    TEXT NOT NULL,
     blocked_by  TEXT NOT NULL DEFAULT '[]',
     status      TEXT NOT NULL,
     planned_by  TEXT NOT NULL DEFAULT '',
     assignee    TEXT NOT NULL DEFAULT '',
     created_at  TEXT NOT NULL,
     updated_at  TEXT NOT NULL
   )`,
  `CREATE TABLE ticket_events (
     id          INTEGER PRIMARY KEY,
     ticket_id   INTEGER NOT NULL REFERENCES tickets(id),
     at          TEXT NOT NULL,
     actor       TEXT NOT NULL,
     from_status TEXT,
     to_status   TEXT NOT NULL
   )`,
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
  // How the board wakes an Agent: argv prefix as JSON (e.g. openbot-cli run <agent>); NULL = it polls.
  `ALTER TABLE agents ADD COLUMN dispatch TEXT`,
  // กระจก todo (ADR-0003): one row while pushing is on; no row = off (the default).
  `CREATE TABLE remote_mirror (
     id              INTEGER PRIMARY KEY CHECK (id = 1),
     url             TEXT NOT NULL,
     board_id        TEXT NOT NULL,
     machine         TEXT NOT NULL,
     push_token      TEXT NOT NULL,
     enabled_at      TEXT NOT NULL,
     last_attempt_at TEXT,
     last_success_at TEXT,
     last_error      TEXT
   )`,
  // pick-task's report on a Ticket (ticket 04): where it runs, which step, which PR.
  `ALTER TABLE tickets ADD COLUMN branch TEXT NOT NULL DEFAULT '';
   ALTER TABLE tickets ADD COLUMN worktree TEXT NOT NULL DEFAULT '';
   ALTER TABLE tickets ADD COLUMN tab TEXT NOT NULL DEFAULT '';
   ALTER TABLE tickets ADD COLUMN step TEXT;
   ALTER TABLE tickets ADD COLUMN model TEXT NOT NULL DEFAULT '';
   ALTER TABLE tickets ADD COLUMN pr_number INTEGER;
   ALTER TABLE tickets ADD COLUMN pr_state TEXT;
   ALTER TABLE tickets ADD COLUMN pr_url TEXT NOT NULL DEFAULT ''`,
  // แผน (Plan) from a planner Agent. 'closed' is never stored: a pending plan with no draft left is closed.
  `CREATE TABLE plans (
     id           INTEGER PRIMARY KEY,
     project_code TEXT NOT NULL,
     agent_id     TEXT REFERENCES agents(id),
     title        TEXT NOT NULL,
     note         TEXT NOT NULL DEFAULT '',
     status       TEXT NOT NULL DEFAULT 'pending',
     feedback     TEXT NOT NULL DEFAULT '',
     new_project  INTEGER NOT NULL DEFAULT 0,
     created_at   TEXT NOT NULL,
     updated_at   TEXT NOT NULL
   );
   ALTER TABLE tickets ADD COLUMN plan_id INTEGER REFERENCES plans(id);
   ALTER TABLE tickets ADD COLUMN plan_order INTEGER`,
  // pick-task's write-back (ticket 07): sections under a heading, and the quota stop flag.
  `CREATE TABLE ticket_sections (
     id        INTEGER PRIMARY KEY,
     ticket_id INTEGER NOT NULL REFERENCES tickets(id),
     at        TEXT NOT NULL,
     author    TEXT NOT NULL,
     heading   TEXT NOT NULL,
     body      TEXT NOT NULL
   );
   CREATE INDEX ticket_sections_by_ticket ON ticket_sections (ticket_id, id);
   ALTER TABLE tickets ADD COLUMN quota_stop_at TEXT`,
  // Images attached to a Ticket (ticket 16). Kept in the database so one file backs up everything (ADR-0002).
  `CREATE TABLE ticket_attachments (
     id        INTEGER PRIMARY KEY,
     ticket_id INTEGER NOT NULL REFERENCES tickets(id),
     filename  TEXT NOT NULL,
     mime      TEXT NOT NULL,
     size      INTEGER NOT NULL,
     data      BLOB NOT NULL,
     author    TEXT NOT NULL,
     at        TEXT NOT NULL
   );
   CREATE INDEX ticket_attachments_by_ticket ON ticket_attachments (ticket_id, id)`,
  // คลังโน้ต (ADR-0005): notes + an FTS5 trigram index (Thai has no spaces) kept in sync by triggers.
  `CREATE TABLE notes (
     id           INTEGER PRIMARY KEY,
     kind         TEXT NOT NULL,
     title        TEXT NOT NULL,
     body         TEXT NOT NULL DEFAULT '',
     tags         TEXT NOT NULL DEFAULT '[]',
     project_code TEXT,
     ticket_ref   TEXT,
     author       TEXT NOT NULL,
     visibility   TEXT NOT NULL,
     pinned       INTEGER NOT NULL DEFAULT 0,
     reviewed_at  TEXT,
     archived_at  TEXT,
     source       TEXT,
     created_at   TEXT NOT NULL,
     updated_at   TEXT NOT NULL
   );
   CREATE INDEX notes_by_project ON notes (project_code, updated_at);
   CREATE VIRTUAL TABLE notes_fts USING fts5(
     title, body, tags, content='notes', content_rowid='id', tokenize='trigram'
   );
   CREATE TRIGGER notes_fts_insert AFTER INSERT ON notes BEGIN
     INSERT INTO notes_fts (rowid, title, body, tags) VALUES (new.id, new.title, new.body, new.tags);
   END;
   CREATE TRIGGER notes_fts_delete AFTER DELETE ON notes BEGIN
     INSERT INTO notes_fts (notes_fts, rowid, title, body, tags) VALUES ('delete', old.id, old.title, old.body, old.tags);
   END;
   CREATE TRIGGER notes_fts_update AFTER UPDATE OF title, body, tags ON notes BEGIN
     INSERT INTO notes_fts (notes_fts, rowid, title, body, tags) VALUES ('delete', old.id, old.title, old.body, old.tags);
     INSERT INTO notes_fts (rowid, title, body, tags) VALUES (new.id, new.title, new.body, new.tags);
   END`,
  // "รัน" (ADR-0006): where a ระบบ's repo is on this machine, and each OpenCode run of a Ticket.
  `ALTER TABLE projects ADD COLUMN repo_path TEXT NOT NULL DEFAULT '';
   CREATE TABLE ticket_runs (
     id         INTEGER PRIMARY KEY,
     ticket_id  INTEGER NOT NULL REFERENCES tickets(id),
     session_id TEXT NOT NULL,
     worktree   TEXT NOT NULL,
     log_path   TEXT NOT NULL,
     pid        INTEGER NOT NULL,
     started_at TEXT NOT NULL,
     ended_at   TEXT,
     failed     INTEGER NOT NULL DEFAULT 0,
     note       TEXT NOT NULL DEFAULT ''
   );
   CREATE INDEX ticket_runs_by_ticket ON ticket_runs (ticket_id, id)`,
  // เครื่อง (ADR-0007): computers whose `devboard runner` may take runs. A removed row stays
  // for the runs that refer to it; only its name becomes free again.
  `CREATE TABLE machines (
     id             INTEGER PRIMARY KEY AUTOINCREMENT,
     name           TEXT NOT NULL,
     token_hash     TEXT NOT NULL UNIQUE,
     last_seen_at   TEXT,
     runner_version TEXT NOT NULL DEFAULT '',
     created_at     TEXT NOT NULL,
     removed_at     TEXT
   );
   CREATE UNIQUE INDEX machines_by_name ON machines (name COLLATE NOCASE) WHERE removed_at IS NULL`,
  // Runs on other machines (ADR-0007). A run there has no pid or log the board could use, so
  // both become nullable (SQLite: rebuild the table). `machine_id` NULL = the server machine;
  // `job_id` is the id the machine's runner reports under. `machine_repos`: which เครื่อง
  // declared it can run which ระบบ, and the `owner/repo` of its origin — never a path.
  `CREATE TABLE ticket_runs_v2 (
     id         INTEGER PRIMARY KEY,
     ticket_id  INTEGER NOT NULL REFERENCES tickets(id),
     session_id TEXT NOT NULL,
     worktree   TEXT NOT NULL,
     log_path   TEXT,
     pid        INTEGER,
     started_at TEXT NOT NULL,
     ended_at   TEXT,
     failed     INTEGER NOT NULL DEFAULT 0,
     note       TEXT NOT NULL DEFAULT '',
     machine_id INTEGER REFERENCES machines(id),
     job_id     TEXT
   );
   INSERT INTO ticket_runs_v2 (id, ticket_id, session_id, worktree, log_path, pid, started_at, ended_at, failed, note)
     SELECT id, ticket_id, session_id, worktree, log_path, pid, started_at, ended_at, failed, note FROM ticket_runs;
   DROP TABLE ticket_runs;
   ALTER TABLE ticket_runs_v2 RENAME TO ticket_runs;
   CREATE INDEX ticket_runs_by_ticket ON ticket_runs (ticket_id, id);
   CREATE UNIQUE INDEX ticket_runs_by_job ON ticket_runs (job_id) WHERE job_id IS NOT NULL;
   CREATE TABLE machine_repos (
     machine_id INTEGER NOT NULL REFERENCES machines(id),
     project_id INTEGER NOT NULL REFERENCES projects(id),
     repo       TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL,
     PRIMARY KEY (machine_id, project_id)
   )`,
  // Ticket 20: what became of the run's worktree once its PR was merged —
  // '' not yet decided · 'removed' · 'kept' (left for the owner; Activity says why) · 'none' (nothing there).
  `ALTER TABLE ticket_runs ADD COLUMN cleanup TEXT NOT NULL DEFAULT ''`,
  // รอบที่ of a แผน: 1 on create_plan, +1 for each revise_plan that answers a send-back.
  // Older plans never counted: one the Agent already revised (pending with feedback) is round 2.
  `ALTER TABLE plans ADD COLUMN round INTEGER NOT NULL DEFAULT 1;
   UPDATE plans SET round = 2 WHERE status = 'pending' AND feedback <> ''`,
  // CI of the Ticket's PR as pr-sync last read it from GitHub (redesign 13).
  `ALTER TABLE tickets ADD COLUMN pr_ci TEXT`,
  // ข้อความถึง Agent (redesign 14): the owner's note on a todo or a Ticket; agent_id NULL = nobody to wake yet.
  `CREATE TABLE messages (
     id           INTEGER PRIMARY KEY,
     agent_id     TEXT REFERENCES agents(id),
     project_code TEXT,
     ticket_ref   TEXT,
     request_id   INTEGER,
     text         TEXT NOT NULL,
     created_at   TEXT NOT NULL
   );
   CREATE INDEX messages_by_agent ON messages (agent_id, id);
   CREATE INDEX messages_by_ticket ON messages (ticket_ref, id)`,
  // The owner stops a run (redesign 12): `stop_requested_at` is set when they ask; a run on
  // another เครื่อง learns it on its runner's next poll. `log_tail`: the end of OpenCode's log
  // that a เครื่อง sends with its report that the run ended (the board has no log of its own there).
  `ALTER TABLE ticket_runs ADD COLUMN stop_requested_at TEXT;
   ALTER TABLE ticket_runs ADD COLUMN log_tail TEXT`,
  // The Agent that holds a Ticket: the last one that wrote on it through the tracker. A message
  // on the Ticket goes to it — not to whoever shares the name in the free-text ผู้ทำ (\`assignee\`).
  `ALTER TABLE tickets ADD COLUMN agent_id TEXT`,
  // staging-uat: the branch of the fix round UAT on staging asked for, set when the owner asks
  // ('' = none open), and the branch each run worked on — what tells the round's runs and
  // worktrees from the merged PR's, whatever the Ticket's status meanwhile.
  `ALTER TABLE tickets ADD COLUMN uat_branch TEXT NOT NULL DEFAULT '';
   ALTER TABLE ticket_runs ADD COLUMN branch TEXT NOT NULL DEFAULT ''`,
  // Sprint Board: Sprints shared by every ระบบ, and the Ticket fields the Sprint page groups by.
  // Every new column is nullable with no REFERENCES, so scripts/rollback-sprint-fields.ts can DROP them.
  `CREATE TABLE sprints (
     id         INTEGER PRIMARY KEY AUTOINCREMENT,
     name       TEXT NOT NULL,
     start_date TEXT NOT NULL,
     end_date   TEXT NOT NULL,
     state      TEXT NOT NULL DEFAULT 'planned',
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   );
   ALTER TABLE tickets ADD COLUMN sprint_id INTEGER;
   ALTER TABLE tickets ADD COLUMN uat_release TEXT;
   ALTER TABLE tickets ADD COLUMN prod_release TEXT;
   ALTER TABLE tickets ADD COLUMN severity TEXT;
   ALTER TABLE tickets ADD COLUMN type TEXT`,
];

/**
 * The schema version whose migration added Sprints and the Sprint Board Ticket fields.
 * scripts/rollback-sprint-fields.ts takes a database at exactly this version back to the one before.
 */
export const SPRINT_FIELDS_VERSION = 24;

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
