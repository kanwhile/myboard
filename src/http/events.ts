import { randomBytes } from "node:crypto";
import type { ChangeFeed, PublishedChange } from "../core/changes.ts";

/**
 * SSE adapter: GET /api/events streams Board Core's change feed to the page.
 *
 *   event: ready   — first frame on every connection; carries `retry` and a
 *                    boot id, so a page that reconnects refetches what it shows
 *   event: change  — one per ChangeEvent, `data` is the event as JSON
 *   : ping         — comment every 20 s so proxies and idle timers keep the line open
 *
 * The browser's EventSource reconnects by itself after `retry` ms when the
 * server restarts. No domain rules live here.
 */

/** How long the browser waits before reconnecting (ms). */
export const RETRY_MS = 2000;
const PING_MS = 20_000;

type Server = { timeout(req: Request, seconds: number): void };

export function createEventHub(changes: ChangeFeed) {
  const boot = randomBytes(6).toString("hex");
  const encoder = new TextEncoder();
  const open = new Set<() => void>();

  function stream(req: Request, server?: Server): Response {
    // An SSE line is idle by design between changes; don't let Bun cut it.
    server?.timeout(req, 0);
    let cleanup = () => {};

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const write = (text: string) => {
          try {
            controller.enqueue(encoder.encode(text));
          } catch {
            cleanup();
          }
        };
        const unsubscribe = changes.subscribe((change: PublishedChange) =>
          write(`id: ${change.seq}\nevent: change\ndata: ${JSON.stringify(change)}\n\n`),
        );
        const ping = setInterval(() => write(": ping\n\n"), PING_MS);
        let done = false;
        cleanup = () => {
          if (done) return;
          done = true;
          unsubscribe();
          clearInterval(ping);
          open.delete(close);
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        };
        const close = () => cleanup();
        open.add(close);
        req.signal.addEventListener("abort", cleanup);
        write(`retry: ${RETRY_MS}\nevent: ready\ndata: ${JSON.stringify({ boot })}\n\n`);
      },
      cancel() {
        cleanup();
      },
    });

    return new Response(body, {
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      },
    });
  }

  return {
    routes: {
      "/api/events": { GET: stream },
    },
    /** End every open stream (server shutdown); pages reconnect on their own. */
    closeAll() {
      for (const close of [...open]) close();
    },
  };
}
