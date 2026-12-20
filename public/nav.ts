/**
 * The top menu (spec "การนำทางและ route"): eight menus in order of
 * importance, each grouping one or more of the board's views as sub-tabs.
 *
 * A view keeps its own route (`#/<view id>`, with an optional `?query`), so
 * every old link and bookmark still lands on the same view; the menu that is
 * lit is the one holding the current view. A ระบบ page (`#/p/<code>…`) sits
 * under "ระบบ".
 */

export type SubTab = {
  /** The view id: the route is `#/<view>` */
  view: string;
  label: string;
  icon: string;
};

export type Menu = {
  id: string;
  label: string;
  /** Colour of the menu's count: coral for รอคุณ, a quiet neutral elsewhere */
  countTone: "danger" | "neutral";
  /** In order; the first is where the menu goes when picked */
  subs: SubTab[];
  /** The page draws its own sub-tab row (beside its search and filters), so the shared row stays hidden. */
  pageTabs?: boolean;
};

const one = (view: string, label: string, icon: string): SubTab[] => [{ view, label, icon }];

export const MENUS: Menu[] = [
  { id: "today", label: "วันนี้", countTone: "neutral", subs: one("today", "วันนี้", "sun") },
  { id: "inbox", label: "รอคุณ", countTone: "danger", subs: one("inbox", "รอคุณ", "inbox") },
  { id: "attention", label: "ต้องโฟกัส", countTone: "neutral", subs: one("attention", "ต้องโฟกัส", "crosshairs") },
  {
    id: "systems",
    label: "ระบบ",
    countTone: "neutral",
    pageTabs: true,
    subs: [
      { view: "overview", label: "การ์ด / ตาราง", icon: "grid-2" },
      { view: "pipeline", label: "Phase Pipeline", icon: "columns" },
      { view: "roadmap", label: "Roadmap", icon: "bars-staggered" },
    ],
  },
  { id: "queue", label: "คิว", countTone: "neutral", subs: one("queue", "คิว", "list-ol") },
  {
    id: "sprint",
    label: "Sprint",
    countTone: "neutral",
    subs: [
      { view: "sprint", label: "Sprint Board", icon: "columns" },
      { view: "sprint/current", label: "Current Sprint", icon: "flag" },
      { view: "sprint/uat", label: "UAT Release", icon: "layers" },
      { view: "sprint/queue", label: "Agent Queue", icon: "list-ol" },
    ],
  },
  { id: "notes", label: "คลังโน้ต", countTone: "neutral", subs: one("notes", "คลังโน้ต", "book") },
  {
    id: "agents",
    label: "Agents",
    countTone: "neutral",
    subs: [
      { view: "agents", label: "Agents", icon: "users" },
      { view: "activity", label: "ความเคลื่อนไหว", icon: "wave-pulse" },
      { view: "agents/machines", label: "เครื่อง", icon: "server" },
      { view: "agents/connect", label: "เชื่อมต่อ Agent", icon: "plug" },
    ],
  },
];

/** Where `#/` (and any unknown route) goes: the วันนี้ page. */
export const DEFAULT_VIEW = "today";

/** The menu holding the ระบบ pages (`#/p/<code>`). */
export const PROJECT_MENU = "systems";

/**
 * The view a hash points at, among `known` view ids: `#/<view>` or
 * `#/<view>/<sub>` with an optional `?query`. A longer id wins
 * (`#/agents/machines` before `#/agents`); unknown routes give `fallback`.
 */
export function viewFromHash(hash: string, known: readonly string[], fallback = DEFAULT_VIEW): string {
  const path = hash.replace(/^#\/?/, "").split("?")[0]!.replace(/\/+$/, "");
  if (known.includes(path)) return path;
  const first = path.split("/")[0]!;
  return known.includes(first) ? first : fallback;
}

/** The menu a view belongs to (`project` = a ระบบ page). */
export function menuOf(view: string): Menu {
  const id = view === "project" ? PROJECT_MENU : MENUS.find((m) => m.subs.some((s) => s.view === view))?.id;
  return MENUS.find((m) => m.id === id) ?? MENUS.find((m) => m.subs.some((s) => s.view === DEFAULT_VIEW))!;
}

/** The sub-tab shown last in each menu, so going back to a menu returns to it. */
const lastSub = new Map<string, string>();

/** Remember the view the owner is on (call on every route). */
export function visit(view: string) {
  if (view !== "project") lastSub.set(menuOf(view).id, view);
}

/** Where picking a menu goes: the sub-tab last shown in it, else its first. */
export function menuTarget(menu: Menu): string {
  return lastSub.get(menu.id) ?? menu.subs[0]!.view;
}
