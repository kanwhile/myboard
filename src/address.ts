/**
 * Where a board listens. Its own module so the runner and the CLI can reach a
 * board without importing the server (ADR-0007).
 */

/** The board only ever listens on loopback (ADR-0001). */
export const HOSTNAME = "127.0.0.1";
export const DEFAULT_PORT = 4545;
