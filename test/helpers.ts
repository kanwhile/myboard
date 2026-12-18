import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer, type RunningServer, type ServerOptions } from "../src/server.ts";

export type TestBoard = {
  url: string;
  /** The board's SQLite file; touch it only inside `restart({ down })`, while nothing is listening. */
  dbPath: string;
  get(path: string): Promise<Response>;
  post(path: string, body: unknown): Promise<Response>;
  patch(path: string, body: unknown): Promise<Response>;
  delete(path: string): Promise<Response>;
  /** Stop the server and start a new one on the same SQLite file (`port`: listen there instead of a random port). */
  /** `down` runs while nothing is listening: what happens while the board is off. */
  restart(options?: { port?: number; down?: () => Promise<void> }): Promise<void>;
  stop(): Promise<void>;
};

export type TestBoardOptions = {
  /** Fixed clock for the server; defaults to the real clock. */
  now?: () => Date;
  /** Todo Mirror push timings / machine name (ticket 14). */
  remote?: ServerOptions["remote"];
  /** Wake-up command timeout (ticket 09). */
  wakeTimeoutMs?: number;
  /** Fake opencode and timings for "รัน" (ticket 18). */
  run?: ServerOptions["run"];
  /** Fake gh and poll interval (ticket 19); without it GitHub cannot be asked. */
  github?: ServerOptions["github"];
  /** When a เครื่อง counts as dropped out / how often the board checks (multi-machine-runs 01). */
  machines?: ServerOptions["machines"];
};

/** The `src` or `href` of every script and link tag on the page, in order. */
export function assetUrls(html: string): string[] {
  const tags = html.match(/<(script|link)\b[^>]*>/g) ?? [];
  return tags.flatMap((tag) => {
    const m = tag.match(/\b(?:src|href)="([^"]+)"/);
    return m ? [m[1]!] : [];
  });
}

/**
 * The served page plus every script and stylesheet it loads, as one string.
 * The page is drawn in the browser, so tests check what this bundle carries.
 */
export async function pageBundle(board: TestBoard): Promise<{ html: string; bundle: string }> {
  const html = await (await board.get("/")).text();
  const bodies = await Promise.all(assetUrls(html).map(async (u) => (await board.get(new URL(u, board.url).pathname)).text()));
  return { html, bundle: bodies.join("\n") };
}

/** Tests never reach the real gh. */
const NO_GH = { bin: "/nonexistent/gh" };

/** Start a board server on a random port with a throwaway SQLite file. */
export async function startTestBoard(options: TestBoardOptions = {}): Promise<TestBoard> {
  const dir = mkdtempSync(join(tmpdir(), "devboard-test-"));
  const dbPath = join(dir, "board.sqlite");
  const start = (port = 0): RunningServer =>
    startServer({ port, dbPath, now: options.now, remote: options.remote, wakeTimeoutMs: options.wakeTimeoutMs, run: options.run, github: options.github ?? NO_GH, machines: options.machines });
  let server = start();

  const send = (method: string, path: string, body?: unknown) =>
    fetch(server.url + path, {
      method,
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

  return {
    get url() {
      return server.url;
    },
    dbPath,
    get: (path) => send("GET", path),
    post: (path, body) => send("POST", path, body),
    patch: (path, body) => send("PATCH", path, body),
    delete: (path) => send("DELETE", path),
    async restart(opts = {}) {
      await server.stop();
      await opts.down?.();
      server = start(opts.port);
    },
    async stop() {
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
