/**
 * The contract between the board and a ตัวรันประจำเครื่อง (`devboard runner`, ADR-0007).
 * Shared by both sides; keep it free of runtime dependencies.
 *
 * Every request to `/api/runner/*` carries
 *   Authorization: Bearer <machine token>
 *   X-Devboard-Runner-Protocol: <RUNNER_PROTOCOL>
 *   X-Devboard-Runner-Version: <devboard version of the runner>
 * and the board answers, in this order:
 *   401 { error: { kind: "unauthorized" } }                 token missing, wrong, or its เครื่อง was removed
 *   426 { error: { kind: "protocol-mismatch", protocol } }  the runner speaks another protocol → `devboard update`
 *   otherwise the route's own answer — and the เครื่อง counts as seen now
 *   (except GET /api/runner/me, which a CLI asks without a runner running).
 *
 * Bump RUNNER_PROTOCOL whenever a runner built before the change could not
 * work with a board built after it (or the other way round).
 */
export const RUNNER_PROTOCOL = 1;

export const RUNNER_PROTOCOL_HEADER = "x-devboard-runner-protocol";
export const RUNNER_VERSION_HEADER = "x-devboard-runner-version";

/** Machine tokens start with this (Agent tokens start with `dvb_`). */
export const MACHINE_TOKEN_PREFIX = "dvm_";

/** A เครื่อง not seen for longer than this is "ไม่ได้ต่อ". */
export const OFFLINE_AFTER_MS = 60_000;

/** How often an idle runner says it is still there — well under OFFLINE_AFTER_MS. */
export const HEARTBEAT_MS = 15_000;

/** Error kind of a 426 answer. */
export const PROTOCOL_MISMATCH = "protocol-mismatch";
