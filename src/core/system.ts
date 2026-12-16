import type { Database } from "bun:sqlite";

/** Facts about the running board for `GET /api/health` and `devboard status`. */
export type SystemInfo = {
  schemaVersion: number;
  agentsConnected: number;
};

export function systemInfo(db: Database): SystemInfo {
  const { user_version } = db.query("PRAGMA user_version").get() as { user_version: number };
  return { schemaVersion: user_version, agentsConnected: countConnectedAgents(db) };
}

/**
 * Seam for ticket 03: the `agents` table may not exist yet. Counts Agents
 * whose token is not revoked when such a column exists.
 */
function countConnectedAgents(db: Database): number {
  const table = db
    .query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'agents'")
    .get();
  if (!table) return 0;
  const columns = (db.query("PRAGMA table_info(agents)").all() as { name: string }[]).map(
    (c) => c.name,
  );
  const where = columns.includes("revoked_at") ? " WHERE revoked_at IS NULL" : "";
  const row = db.query(`SELECT COUNT(*) AS n FROM agents${where}`).get() as { n: number };
  return row.n;
}
