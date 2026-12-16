/**
 * A fake Todo Mirror on 127.0.0.1: records every request a board sends it.
 * Tests point the board at this — never at a real URL.
 */
export type ReceivedRequest = {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: any;
};

export type FakeMirror = {
  url: string;
  received: ReceivedRequest[];
  /** Answer every following request with this status (default 200). */
  respondWith(status: number): void;
  /** Wait until `count` requests matched `filter`; returns them. */
  waitFor(count: number, filter?: (r: ReceivedRequest) => boolean, timeoutMs?: number): Promise<ReceivedRequest[]>;
  stop(): Promise<void>;
};

export function startFakeMirror(): FakeMirror {
  const received: ReceivedRequest[] = [];
  let status = 200;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const text = await req.text();
      received.push({
        method: req.method,
        path: new URL(req.url).pathname,
        headers: Object.fromEntries(req.headers),
        body: text ? JSON.parse(text) : null,
      });
      if (status >= 400) return Response.json({ error: "fake mirror says no" }, { status });
      return req.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json({ ok: true });
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    received,
    respondWith(next) {
      status = next;
    },
    async waitFor(count, filter = () => true, timeoutMs = 3000) {
      const end = Date.now() + timeoutMs;
      for (;;) {
        const matched = received.filter(filter);
        if (matched.length >= count) return matched;
        if (Date.now() > end) throw new Error(`fake mirror: wanted ${count} requests, got ${matched.length}`);
        await Bun.sleep(10);
      }
    },
    async stop() {
      await server.stop(true);
    },
  };
}
