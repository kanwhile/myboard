/**
 * เครื่อง (Machine, ADR-0007) as the API returns it.
 * Keep this file free of runtime dependencies — it is bundled into the browser.
 */
export type Machine = {
  /** Stable id; a name that is removed and added again gets a new one. */
  id: number;
  name: string;
  /** Its runner was heard from recently enough (`seenWithin`), by the board's clock. */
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

/** A machine "รัน" may go to; `name` is what the run request takes (`"server"` = the board's own machine). */
export type RunTarget = { name: string; connected: boolean };

/** Where a Ticket's next run may go, as the board decides it (`GET /api/tickets/:ref/run`). */
export type RunPlacement = {
  /** Code of the Ticket's ระบบ. */
  project: string;
  /** The machine the run will go to whatever is asked (work in progress stays where its last run was), or null. */
  pinned: string | null;
  /** Every machine that can run the Ticket's ระบบ. */
  targets: RunTarget[];
  /** The run request must name one of `targets` — ask the owner. */
  choose: boolean;
  /**
   * Why รัน would be refused now (another run of the ระบบ, blocked, the machine it
   * must go back to is not connected …), in the words the run request answers
   * with; null = it may run. A page shows it as it is, without rules of its own.
   */
  cannotRun: string | null;
};

/** Names that mean the server machine itself (it needs no runner). */
export const RESERVED_MACHINE_NAMES = [SERVER_MACHINE];
export const MAX_MACHINE_NAME = 40;

/** Was a เครื่อง last seen recently enough to count as connected? The one rule for "ต่ออยู่" and for a run being `lost`. */
export function seenWithin(lastSeenAt: string | null, now: Date, offlineAfterMs: number): boolean {
  return lastSeenAt !== null && now.getTime() - Date.parse(lastSeenAt) <= offlineAfterMs;
}
