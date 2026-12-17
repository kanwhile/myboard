/**
 * Where the open Ticket lives in the URL (spec "การนำทางและ route").
 *
 * - On its ระบบ page: `#/p/<code>/<ref>` (as before).
 * - Over any other view: that view's own route plus `ticket=<ref>` in its
 *   query, e.g. `#/queue?ticket=PAY-GW-3` or `#/overview?phase=…&ticket=…`.
 *
 * Closing the drawer removes the Ticket and leaves the view's route as it was.
 */

import { projectHref, ticketHref } from "./format.ts";

export const TICKET_PARAM = "ticket";

const PROJECT_ROUTE = /^#\/p\/([^/?]+)(?:\/([^/?]+))?$/;

function split(hash: string): [path: string, query: string] {
  const i = hash.indexOf("?");
  return i < 0 ? [hash, ""] : [hash.slice(0, i), hash.slice(i + 1)];
}

/** The Ticket ref a hash opens, upper-cased, or null. */
export function ticketInHash(hash: string): string | null {
  const [path, query] = split(hash);
  const onPage = path.match(PROJECT_ROUTE)?.[2];
  const ref = onPage ? decodeURIComponent(onPage) : new URLSearchParams(query).get(TICKET_PARAM);
  return ref ? ref.toUpperCase() : null;
}

/**
 * The hash that opens `ref` over the page `hash` shows. On a ระบบ page the
 * Ticket goes in the path (another ระบบ's Ticket opens on that ระบบ's page).
 */
export function hashWithTicket(hash: string, ref: string, code: string): string {
  const [path, query] = split(hash || "#/");
  if (PROJECT_ROUTE.test(path)) return ticketHref(code, ref);
  const params = new URLSearchParams(query);
  params.set(TICKET_PARAM, ref);
  return `${path}?${params}`;
}

/** The hash of the page under the drawer: `hash` without its Ticket. */
export function hashWithoutTicket(hash: string): string {
  const [path, query] = split(hash);
  const project = path.match(PROJECT_ROUTE);
  if (project) return projectHref(decodeURIComponent(project[1]!));
  const params = new URLSearchParams(query);
  params.delete(TICKET_PARAM);
  const rest = params.toString();
  return `${path}${rest ? `?${rest}` : ""}`;
}

/**
 * A view rewriting its own query (filters) keeps the open Ticket:
 * `keepTicket("#/overview?q=pos")` while `?ticket=X` is open gives
 * `#/overview?q=pos&ticket=X`.
 */
export function keepTicket(next: string, current = location.hash): string {
  const [path] = split(current);
  const ref = PROJECT_ROUTE.test(path) ? null : new URLSearchParams(split(current)[1]).get(TICKET_PARAM);
  if (!ref) return next;
  const [nextPath, nextQuery] = split(next);
  const params = new URLSearchParams(nextQuery);
  params.set(TICKET_PARAM, ref);
  return `${nextPath}?${params}`;
}

/** A view's query without the Ticket, for views that read their own filters from it. */
export function viewQuery(hash: string): URLSearchParams | null {
  const [, query] = split(hash);
  const params = new URLSearchParams(query);
  params.delete(TICKET_PARAM);
  return [...params.keys()].length ? params : null;
}
