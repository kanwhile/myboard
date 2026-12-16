import type { Database } from "bun:sqlite";
import { systemInfo } from "../core/system.ts";
import { VERSION } from "../version.ts";

/** `GET /api/health`: liveness + facts the CLI shows in `devboard status`. */
export function systemRoutes(db: Database, dbPath: string) {
  return {
    "/api/health": {
      GET: () =>
        Response.json({ ok: true, version: VERSION, pid: process.pid, dbPath, ...systemInfo(db) }),
    },
  };
}
