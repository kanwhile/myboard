/**
 * Domain vocabulary shared by Board Core and the web page.
 * Keep this file free of runtime dependencies — it is bundled into the browser.
 */

export const PHASES = [
  "Idea / Scoping",
  "Design / Architecture",
  "In Development",
  "Testing / UAT",
  "Deployed / Live",
  "Maintenance / On Hold",
] as const;
export type Phase = (typeof PHASES)[number];

export const HEALTHS = ["On Track", "At Risk", "Blocked"] as const;
export type Health = (typeof HEALTHS)[number];

export type Links = { repo: string; staging: string; prod: string };

/** ระบบ as returned by the API. */
export type Project = {
  code: string;
  name: string;
  category: string;
  phase: Phase;
  health: Health;
  nextFocus: string;
  blocker: string;
  stack: string[];
  links: Links;
  startDate: string | null;
  targetDate: string | null;
  createdAt: string;
  updatedAt: string;
  /** Whole days since `updatedAt`, as of the board's clock. */
  daysSinceUpdate: number;
  /** True when the ระบบ should carry the "นิ่ง n วัน" label. */
  stale: boolean;
};
