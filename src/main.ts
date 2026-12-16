/**
 * Board server entry point.
 *
 *   bun start                  serve on 127.0.0.1:4545
 *   bun start --seed           add sample ระบบ that are missing, then serve
 *   bun run seed               add sample ระบบ and exit
 *
 * Env: DEVBOARD_DB (SQLite file, default ./data/devboard.sqlite),
 *      DEVBOARD_PORT (default 4545).
 */
import { resolve } from "node:path";
import { openDatabase } from "./db.ts";
import { seedBoard } from "./seed.ts";
import { DEFAULT_PORT, startServer } from "./server.ts";

const args = new Set(process.argv.slice(2));
const dbPath = resolve(process.env.DEVBOARD_DB ?? "data/devboard.sqlite");
const port = Number(process.env.DEVBOARD_PORT ?? DEFAULT_PORT);

if (args.has("--seed") || args.has("--seed-only")) {
  const db = openDatabase(dbPath);
  const added = seedBoard(db);
  db.close();
  console.log(added.length ? `seeded: ${added.join(", ")}` : "seed: nothing to add");
  if (args.has("--seed-only")) process.exit(0);
}

const server = startServer({ dbPath, port });
console.log(`Dev Command Center → ${server.url}  (db: ${dbPath})`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await server.stop();
    process.exit(0);
  });
}
