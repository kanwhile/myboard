/**
 * Loopback guard for every HTTP API route (/api/*, /mcp).
 *
 * The board binds to 127.0.0.1 (ADR-0001), but the owner's browser can still
 * be pointed at it by any web page: a cross-site "simple" POST needs no
 * preflight, and DNS rebinding lets a foreign host name resolve to 127.0.0.1.
 * So a request is answered only when
 *   - its Host header names this machine (stops DNS rebinding), and
 *   - its Origin, when the client sends one, is a page on this machine
 *     (stops cross-site requests; browsers always send Origin on POST).
 * CLI tools (curl, the devboard CLI, Agents) send no Origin and pass.
 */

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function isLoopbackOrigin(origin: string): boolean {
  try {
    return LOOPBACK_HOSTS.has(new URL(origin).hostname);
  } catch {
    return false;
  }
}

function isLoopbackHost(host: string | null): boolean {
  if (!host) return false;
  return isLoopbackOrigin(`http://${host}`);
}

/** Why the request must be refused, or null when it may go through. */
export function refusal(req: Request): string | null {
  if (!isLoopbackHost(req.headers.get("host"))) return "Host not allowed";
  const origin = req.headers.get("origin");
  if (origin && !isLoopbackOrigin(origin)) return "Origin not allowed";
  return null;
}

type Handler = (req: any, server?: any) => Response | Promise<Response>;
type RouteValue = Handler | Record<string, Handler> | Response | Blob | object;

function guarded(handler: Handler): Handler {
  return (req, server) => {
    const reason = refusal(req);
    if (reason) return Response.json({ error: { kind: "forbidden", message: reason } }, { status: 403 });
    return handler(req, server);
  };
}

/** Wrap every handler of the given routes in the loopback guard. */
export function guardRoutes<T extends Record<string, RouteValue>>(routes: T): T {
  const out: Record<string, RouteValue> = {};
  for (const [path, value] of Object.entries(routes)) {
    if (typeof value === "function") out[path] = guarded(value as Handler);
    else if (value && typeof value === "object" && !(value instanceof Response) && !(value instanceof Blob)) {
      out[path] = Object.fromEntries(
        Object.entries(value).map(([method, h]) => [method, typeof h === "function" ? guarded(h as Handler) : h]),
      );
    } else out[path] = value;
  }
  return out as T;
}
