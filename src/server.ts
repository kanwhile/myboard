import { createAgentDesk } from "./core/agents.ts";
import { createBoard } from "./core/board.ts";
import { createInbox } from "./core/inbox.ts";
import { createAttention } from "./core/attention.ts";
import { openDatabase } from "./db.ts";
import { agentRoutes } from "./http/agents-rest.ts";
import { inboxRoutes } from "./http/inbox-rest.ts";
import { mcpRoutes } from "./http/mcp.ts";
import { apiNotFound, restRoutes } from "./http/rest.ts";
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
  const desk = createAgentDesk(db, board, options.now);
  const inbox = createInbox(db, board, desk, options.now);
  const attention = createAttention(board, inbox);

  const server = Bun.serve({
    hostname: HOSTNAME,
    port: options.port ?? DEFAULT_PORT,
    // Bundle the page once at startup; `bun --watch` restarts on edits.
    development: false,
    routes: {
      "/": indexPage,
      ...restRoutes(board),
      ...agentRoutes(desk),
      ...inboxRoutes(inbox, attention),
      ...mcpRoutes(board, desk, inbox),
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
