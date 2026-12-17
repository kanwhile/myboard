/**
 * เครื่อง (Machine, ADR-0007) as the API returns it.
 * Keep this file free of runtime dependencies — it is bundled into the browser.
 */
export type Machine = {
  /** Stable id; a name that is removed and added again gets a new one. */
  id: number;
  name: string;
  /** Seen within the last 60 seconds, by the board's clock. */
  connected: boolean;
  /** Last request from this machine's runner; null until it first connects. */
  lastSeenAt: string | null;
  /** devboard version of the runner that last connected; "" until it does. */
  runnerVersion: string;
  createdAt: string;
};

/** Names that mean the server machine itself (it needs no runner). */
export const RESERVED_MACHINE_NAMES = ["server"];
export const MAX_MACHINE_NAME = 40;
