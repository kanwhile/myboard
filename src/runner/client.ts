import { VERSION } from "../version.ts";
import type { RunnerConfig } from "./config.ts";
import { PROTOCOL_MISMATCH, RUNNER_PROTOCOL, RUNNER_PROTOCOL_HEADER, RUNNER_VERSION_HEADER } from "../core/runner-protocol.ts";

/** How the runner calls the board's `/api/runner/*` (contract: src/core/runner-protocol.ts). Never throws. */

export type RunnerReply<T> =
  | { ok: true; status: number; data: T }
  | {
      ok: false;
      /**
       * unreachable  no answer (board down, tunnel down, timeout)
       * unauthorized 401 — the token is wrong or the เครื่อง was removed
       * protocol     426 — board and runner must be the same version
       * unavailable  5xx — the board (or something on the way) could not deal with it now
       * refused      any other non-2xx (4xx): the board's answer; `status` and its `kind` say which
       *
       * Only `refused` is an answer about what was asked. After any of the
       * others the board may or may not have acted: ask again.
       */
      reason: "unreachable" | "unauthorized" | "protocol" | "unavailable" | "refused";
      status?: number;
      kind?: string;
      message: string;
    };

export type RunnerRequest = { method?: string; body?: unknown; timeoutMs?: number; signal?: AbortSignal };

export async function callBoard<T>(
  config: Pick<RunnerConfig, "board" | "token">,
  path: string,
  request: RunnerRequest = {},
): Promise<RunnerReply<T>> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${config.token}`,
    [RUNNER_PROTOCOL_HEADER]: String(RUNNER_PROTOCOL),
    [RUNNER_VERSION_HEADER]: VERSION,
  };
  if (request.body !== undefined) headers["content-type"] = "application/json";
  const timeout = AbortSignal.timeout(request.timeoutMs ?? 10_000);
  let res: Response;
  try {
    res = await fetch(config.board + path, {
      method: request.method ?? "POST",
      headers,
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
      signal: request.signal ? AbortSignal.any([timeout, request.signal]) : timeout,
    });
  } catch (err) {
    return { ok: false, reason: "unreachable", message: err instanceof Error ? err.message : String(err) };
  }
  const data = (await res.json().catch(() => ({}))) as any;
  if (res.ok) return { ok: true, status: res.status, data: data as T };
  const kind = typeof data?.error?.kind === "string" ? (data.error.kind as string) : undefined;
  const message = typeof data?.error?.message === "string" ? (data.error.message as string) : `HTTP ${res.status}`;
  const reason =
    res.status === 401
      ? "unauthorized"
      : res.status === 426 || kind === PROTOCOL_MISMATCH
        ? "protocol"
        : res.status >= 500
          ? "unavailable"
          : "refused";
  return { ok: false, reason, status: res.status, kind, message };
}
