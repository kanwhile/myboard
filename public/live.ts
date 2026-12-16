import type { PublishedChange } from "../src/core/changes.ts";

/**
 * Live updates: one EventSource on /api/events for the whole page.
 * The browser reconnects by itself after the server restarts (the server
 * sends `retry`); every `ready` after the first means "you may have missed
 * changes", so listeners refetch what they show.
 */

export type LiveHandlers = {
  /** A change happened on the board. */
  change(change: PublishedChange): void;
  /** (Re)connected after a drop or server restart — refetch everything shown. */
  resync(): void;
  /** Connection state for the header indicator. */
  status(online: boolean): void;
};

const FALLBACK_RETRY_MS = 3000;

export function connectLive(handlers: LiveHandlers) {
  let source: EventSource | null = null;
  let connectedBefore = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function open() {
    source = new EventSource("/api/events");
    source.addEventListener("ready", () => {
      handlers.status(true);
      if (connectedBefore) handlers.resync();
      connectedBefore = true;
    });
    source.addEventListener("change", (e) => {
      try {
        handlers.change(JSON.parse((e as MessageEvent).data));
      } catch (err) {
        console.error("live change failed", err);
      }
    });
    source.addEventListener("error", () => {
      handlers.status(false);
      // CONNECTING = the browser retries on its own. CLOSED = it gave up
      // (e.g. the server answered with an error page while starting): retry ourselves.
      if (source?.readyState === EventSource.CLOSED) {
        source.close();
        clearTimeout(timer);
        timer = setTimeout(open, FALLBACK_RETRY_MS);
      }
    });
  }

  open();
}

/* ===== Render guard ===== */

/**
 * Live changes must not wipe what the owner is doing. A live re-render waits
 * while focus is in a field inside `root` or a drag is in progress, and runs
 * once they finish. Dialogs live outside `root`, so they are never touched.
 */
export function createRenderGuard(root: () => HTMLElement, render: () => void) {
  let pending = false;
  let dragging = false;

  function busy(): boolean {
    if (dragging) return true;
    const el = document.activeElement as HTMLElement | null;
    if (!el || !root().contains(el)) return false;
    // Kit controls (`<wa-input>` …) hold focus on their host element.
    return el.matches(
      "input, textarea, select, wa-input, wa-textarea, wa-select, [contenteditable=''], [contenteditable='true']",
    );
  }

  function flush() {
    if (!pending || busy()) return;
    pending = false;
    render();
  }

  document.addEventListener("dragstart", () => (dragging = true), true);
  for (const type of ["dragend", "drop"]) {
    document.addEventListener(type, () => {
      dragging = false;
      setTimeout(flush);
    }, true);
  }
  // focusout fires before focus lands elsewhere; check on the next tick.
  document.addEventListener("focusout", () => setTimeout(flush), true);

  /** Re-render now, or as soon as the owner is done typing / dragging. */
  return function liveRender() {
    pending = true;
    flush();
  };
}
