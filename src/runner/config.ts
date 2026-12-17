import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Paths } from "../cli/paths.ts";

/**
 * `runner.json` — what a ตัวรันประจำเครื่อง knows (ADR-0007). It sits next to the
 * board's `config.json` but is its own file: a machine may have one, the other,
 * or both. It holds the machine token, so it is always written 0600.
 *
 * Later setup steps add their own keys (repo paths, the SSH tunnel); read →
 * change → write the whole object so nobody drops a key they do not know.
 */
export type RunnerConfig = {
  /** Origin of the board as this machine reaches it, no trailing slash: `http://127.0.0.1:4545`. */
  board: string;
  /** This machine's token from `devboard machine add`. */
  token: string;
  [key: string]: unknown;
};

/** The runner config of this machine, or null when it was never set up (or the file is unusable). */
export function readRunnerConfig(paths: Paths): RunnerConfig | null {
  if (!existsSync(paths.runnerConfigFile)) return null;
  try {
    const value = JSON.parse(readFileSync(paths.runnerConfigFile, "utf8"));
    if (typeof value?.board !== "string" || typeof value?.token !== "string") return null;
    return value as RunnerConfig;
  } catch {
    return null;
  }
}

export function writeRunnerConfig(paths: Paths, config: RunnerConfig) {
  const file = paths.runnerConfigFile;
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

/** `http://127.0.0.1:4545/` → `http://127.0.0.1:4545`; null when it is not an http(s) URL. */
export function boardOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
  } catch {
    return null;
  }
}
