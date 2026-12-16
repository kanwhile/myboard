/**
 * Board Core — the change feed.
 *
 * Every write in Board Core publishes one ChangeEvent here; the SSE adapter
 * (src/http/events.ts) forwards each event to every open page. To make a new
 * kind of change show up live, call — right after the write succeeds:
 *
 *   board.changes.publish({ type: "todo.created", project: code, data: todo, toast: `🙋 ${agent} ฝาก todo: ${title}` });
 *
 * Set `toast` only for events the owner must not miss (todo ใหม่, แผนใหม่, PR เปิด);
 * the page shows it as a toast. Everything else just re-renders quietly.
 */

/** Known change types; new tickets may add their own string (`<thing>.<verb>`). */
export type ChangeType =
  | "project.created"
  | "project.updated"
  | "ticket.created"
  | "ticket.updated"
  | "agent.changed"
  | "agent.removed"
  | "activity.added"
  | (string & {});

export type ChangeEvent = {
  type: ChangeType;
  /** ระบบ the change belongs to, if any (lets a page skip unrelated changes). */
  project?: string | null;
  /** The changed record as the REST API would return it. */
  data?: unknown;
  /** Short message the page shows as a toast. */
  toast?: string;
};

export type PublishedChange = ChangeEvent & { seq: number; at: string };

export type ChangeListener = (change: PublishedChange) => void;

export type ChangeFeed = ReturnType<typeof createChangeFeed>;

export function createChangeFeed(now: () => Date = () => new Date()) {
  const listeners = new Set<ChangeListener>();
  let seq = 0;

  /** Tell every open page that something changed. Never throws into the caller. */
  function publish(event: ChangeEvent): PublishedChange {
    const change = { ...event, seq: ++seq, at: now().toISOString() };
    for (const listener of listeners) {
      try {
        listener(change);
      } catch (err) {
        console.error("change listener failed", err);
      }
    }
    return change;
  }

  /** Returns an unsubscribe function. */
  function subscribe(listener: ChangeListener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return { publish, subscribe };
}
