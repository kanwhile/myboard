import { createBoard } from "./core/board.ts";
import { openDatabase } from "./db.ts";
import { apiNotFound, restRoutes } from "./http/rest.ts";
import { systemRoutes } from "./http/system.ts";
import indexPage from "../public/index.html";

/** The board only ever listens on loopback (ADR-0001). */
export const HOSTNAME = "127.0.0.1";
export const DEFAULT_PORT = 4545;

export type ServerOptions = {
  dbPath: string;
  /** 0 picks a free port (tests). */
  port?: number;
  now?: () => Date;
};

export type RunningServer = {
  url: string;
  port: number;
  stop(): Promise<void>;
};

export function startServer(options: ServerOptions): RunningServer {
  const db = openDatabase(options.dbPath);
  const board = createBoard(db, options.now);

  const server = Bun.serve({
    hostname: HOSTNAME,
    port: options.port ?? DEFAULT_PORT,
    // Bundle the page once at startup; `bun --watch` restarts on edits.
    development: false,
    routes: {
      "/": indexPage,
      ...restRoutes(board),
      ...systemRoutes(db, options.dbPath),
      "/api/*": apiNotFound,
    },
    fetch: () => new Response("Not found", { status: 404 }),
  });

  return {
    url: `http://${HOSTNAME}:${server.port}`,
    port: server.port!,
    async stop() {
      await server.stop(true);
      db.close();
    },
  };
}
