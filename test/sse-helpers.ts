import type { TestBoard } from "./helpers.ts";

export type SseMessage = { event: string; id?: string; retry?: number; data: any };

export type EventStream = {
  /** Wait for the next message that matches; earlier non-matching ones are skipped. */
  next(match?: (m: SseMessage) => boolean, timeoutMs?: number): Promise<SseMessage>;
  /** Resolves once the server ends the stream. */
  closed: Promise<void>;
  close(): void;
};

/** Open GET /api/events the way a browser EventSource would and parse the SSE frames. */
export async function openEventStream(board: TestBoard): Promise<EventStream> {
  const abort = new AbortController();
  const res = await fetch(board.url + "/api/events", {
    headers: { accept: "text/event-stream" },
    signal: abort.signal,
  });
  if (res.status !== 200) throw new Error(`events: HTTP ${res.status}`);
  if (!res.headers.get("content-type")?.startsWith("text/event-stream")) {
    throw new Error(`events: content-type ${res.headers.get("content-type")}`);
  }

  const queue: SseMessage[] = [];
  const waiters: (() => void)[] = [];
  let ended = false;
  const wake = () => waiters.splice(0).forEach((w) => w());

  const closed = (async () => {
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let cut: number;
        while ((cut = buffer.indexOf("\n\n")) !== -1) {
          const frame = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          const msg = parseFrame(frame);
          if (msg) queue.push(msg);
        }
        wake();
      }
    } catch {
      /* aborted */
    } finally {
      ended = true;
      wake();
    }
  })();

  async function next(match: (m: SseMessage) => boolean = () => true, timeoutMs = 2000): Promise<SseMessage> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const i = queue.findIndex(match);
      if (i !== -1) return queue.splice(0, i + 1).pop()!;
      queue.length = 0;
      if (ended) throw new Error("event stream ended before a matching message");
      const left = deadline - Date.now();
      if (left <= 0) throw new Error("timed out waiting for an event");
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        waiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
  }

  return { next, closed, close: () => abort.abort() };
}

function parseFrame(frame: string): SseMessage | null {
  const msg: SseMessage = { event: "message", data: undefined };
  const data: string[] = [];
  for (const line of frame.split("\n")) {
    if (line === "" || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "event") msg.event = value;
    else if (field === "id") msg.id = value;
    else if (field === "retry") msg.retry = Number(value);
    else if (field === "data") data.push(value);
  }
  if (data.length === 0 && msg.retry === undefined) return null;
  msg.data = data.length ? JSON.parse(data.join("\n")) : undefined;
  return msg;
}
