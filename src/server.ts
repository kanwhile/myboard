import { dirname, join } from "node:path";
import { createAgentDesk } from "./core/agents.ts";
import { createBoard } from "./core/board.ts";
import { createInbox } from "./core/inbox.ts";
import { createMessages } from "./core/messages.ts";
import { createMachines, type MachineOptions } from "./core/machines.ts";
import { createNotes } from "./core/notes.ts";
import { createNoteBridges } from "./core/note-bridges.ts";
import { createPlans } from "./core/plans.ts";
import { createSprints } from "./core/sprints.ts";
import { createAttention } from "./core/attention.ts";
import { createRunner, type RunOptions } from "./core/runner.ts";
import { createPrSync, type GithubOptions } from "./core/pr-sync.ts";
import { createCleanup } from "./core/cleanup.ts";
import { createTracker } from "./core/tracker.ts";
import { createWaker } from "./core/waker.ts";
import { createRemoteMirror, type RemoteOptions } from "./core/remote.ts";
import { DEFAULT_PORT, HOSTNAME } from "./address.ts";
import { openDatabase } from "./db.ts";
import { agentRoutes } from "./http/agents-rest.ts";
import { attachmentRoutes } from "./http/attachments-rest.ts";
import { inboxRoutes } from "./http/inbox-rest.ts";
import { machineRoutes, runnerRoutes } from "./http/machines-rest.ts";
import { noteRoutes } from "./http/notes-rest.ts";
import { noteBridgeRoutes } from "./http/note-bridges-rest.ts";
import { planRoutes } from "./http/plans-rest.ts";
import { sprintRoutes } from "./http/sprints-rest.ts";
import { createEventHub } from "./http/events.ts";
import { mcpRoutes } from "./http/mcp.ts";
import { remoteRoutes } from "./http/remote-rest.ts";
import { apiNotFound, restRoutes } from "./http/rest.ts";
import { systemRoutes } from "./http/system.ts";
import { trackerRoutes } from "./http/tracker-rest.ts";
import { guardRoutes } from "./http/guard.ts";
import indexPage from "../public/index.html";

export type ServerOptions = {
  dbPath: string;
  /** 0 picks a free port (tests). */
  port?: number;
  now?: () => Date;
  /** กระจก todo push timings / machine name; pushing itself is switched on via /api/remote. */
  remote?: RemoteOptions;
  /** How long a wake-up command may run before it counts as started (tests). */
  wakeTimeoutMs?: number;
  /** The opencode executable and timings for "รัน" (tests). */
  run?: RunOptions;
  /** The gh executable and poll interval for PRs in review (tests). */
  github?: GithubOptions;
  /** When a เครื่อง counts as dropped out, and how often the board checks (tests). */
  machines?: Partial<MachineOptions>;
};

export type RunningServer = {
  url: string;
  port: number;
  stop(): Promise<void>;
};

export function startServer(options: ServerOptions): RunningServer {
  const db = openDatabase(options.dbPath);
  // Owner edits land in the shared Activity feed; `desk` exists by the time an edit happens.
  const board = createBoard(db, options.now, (entry) => void desk.recordActivity(entry), { offlineAfterMs: options.machines?.offlineAfterMs });
  const desk = createAgentDesk(db, board, options.now);
  const inbox = createInbox(db, board, desk, options.now);
  const plans = createPlans(db, board, desk, options.now);
  const sprints = createSprints(db, board, desk, options.now);
  const notes = createNotes(db, board, desk, options.now);
  const noteBridges = createNoteBridges(board, notes, inbox, desk);
  const attention = createAttention(board, inbox);
  const messages = createMessages(db, board, desk, inbox, options.now);
  const waker = createWaker(desk, inbox, board.changes, { timeoutMs: options.wakeTimeoutMs });
  const machines = createMachines(db, board.changes, options.now, { offlineAfterMs: board.offlineAfterMs, sweepMs: options.machines?.sweepMs });
  const runner = createRunner(db, board, desk, machines, join(dirname(options.dbPath), "runs"), options.now, options.run);
  const tracker = createTracker(board, desk, inbox, (ref) => runner.where(ref).cannotRun);
  const cleanup = createCleanup(db, board, desk);
  const prSync = createPrSync(board, desk, inbox, tracker, machines, options.github);
  const events = createEventHub(board.changes);
  const remote = createRemoteMirror(db, inbox, board.changes, options.now, options.remote);

  const server = Bun.serve({
    hostname: HOSTNAME,
    port: options.port ?? DEFAULT_PORT,
    // Bundle the page once at startup; `bun --watch` restarts on edits.
    development: false,
    routes: {
      "/": indexPage,
      // Every API route answers only this machine's pages and tools.
      ...guardRoutes({
        ...restRoutes(board, runner),
        ...attachmentRoutes(board),
        ...agentRoutes(desk),
        ...inboxRoutes(inbox, attention, prSync, messages),
        ...planRoutes(plans),
        ...sprintRoutes(sprints, board),
        ...noteRoutes(notes),
        ...noteBridgeRoutes(noteBridges),
        ...mcpRoutes({ board, desk, inbox, messages, tracker, plans, notes, sprints }),
        ...trackerRoutes(tracker, runner, messages),
        ...systemRoutes(db, desk, options.dbPath),
        ...remoteRoutes(remote),
        ...machineRoutes(machines, runner),
        ...runnerRoutes(machines, runner, cleanup),
        ...events.routes,
        "/api/*": apiNotFound,
      }),
    },
    fetch: () => new Response("Not found", { status: 404 }),
  });

  let stopped: Promise<void> | undefined;
  return {
    url: `http://${HOSTNAME}:${server.port}`,
    port: server.port!,
    stop() {
      stopped ??= (async () => {
        events.closeAll();
        remote.stop();
        runner.stop();
        machines.stop();
        prSync.stop();
        await cleanup.stop();
        await waker.stop();
        await server.stop(true);
        db.close();
      })();
      return stopped;
    },
  };
}
