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
  /** ระบบ this machine declared it can run (`devboard runner repo add`), by code; `repo` = `owner/repo` of its origin or "". Never a path. */
  projects: MachineProject[];
};

export type MachineProject = { code: string; repo: string };

/** The server machine in `{ machine }` of a run request and in a run's `machine`. It is not a row of `machines`. */
export const SERVER_MACHINE = "server";

/** Names that mean the server machine itself (it needs no runner). */
export const RESERVED_MACHINE_NAMES = [SERVER_MACHINE];
export const MAX_MACHINE_NAME = 40;

/** Was a เครื่อง last seen recently enough to count as connected? The one rule for "ต่ออยู่" and for a run being `lost`. */
export function seenWithin(lastSeenAt: string | null, now: Date, offlineAfterMs: number): boolean {
  return lastSeenAt !== null && now.getTime() - Date.parse(lastSeenAt) <= offlineAfterMs;
}
