import type { Database } from "bun:sqlite";
import type { AgentDesk } from "./agents.ts";

/** Facts about the running board for `GET /api/health` and `devboard status`. */
export type SystemInfo = {
  schemaVersion: number;
  /** Agents whose token is live and whose heartbeat is recent (not offline). */
  agentsConnected: number;
};

export function systemInfo(db: Database, desk: AgentDesk): SystemInfo {
  const { user_version } = db.query("PRAGMA user_version").get() as { user_version: number };
  const agentsConnected = desk.listAgents().filter((a) => a.status !== "offline").length;
  return { schemaVersion: user_version, agentsConnected };
}
