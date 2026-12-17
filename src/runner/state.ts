import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Paths } from "../cli/paths.ts";
import { isAlive } from "../cli/service.ts";

/**
 * What the running `devboard runner` says about itself, for `devboard status` /
 * `stop` on the same machine (the CLI cannot look inside the process). Only the
 * runner process writes it; it removes the file when it stops cleanly.
 */
export type RunnerState = {
  pid: number;
  version: string;
  startedAt: string;
  /** Did the last call to the board succeed, and if not, why (the owner's words). */
  connected: boolean;
  problem: string | null;
  /** The SSH tunnel this runner keeps open; null when none is configured. */
  tunnel: { pid: number | null; problem: string | null } | null;
};

export function readRunnerState(paths: Paths): RunnerState | null {
  if (!existsSync(paths.runnerStateFile)) return null;
  try {
    const value = JSON.parse(readFileSync(paths.runnerStateFile, "utf8"));
    return typeof value?.pid === "number" ? (value as RunnerState) : null;
  } catch {
    return null;
  }
}

export function writeRunnerState(paths: Paths, state: RunnerState) {
  const file = paths.runnerStateFile;
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, file);
}

export function clearRunnerState(paths: Paths) {
  rmSync(paths.runnerStateFile, { force: true });
}

/** The command line of a live process, or null. */
export function commandOf(pid: number): string | null {
  if (!Number.isInteger(pid) || pid <= 0 || !isAlive(pid)) return null;
  const ps = Bun.spawnSync(["ps", "-o", "command=", "-p", String(pid)], { stderr: "ignore" });
  const command = ps.stdout.toString().trim();
  return ps.exitCode === 0 && command ? command : null;
}

/**
 * The state of the runner that is running right now, or null. A pid in the
 * file is only believed when that process is alive and its command line is
 * `… runner`, so a recycled pid is never signalled.
 */
export function liveRunner(paths: Paths): RunnerState | null {
  const state = readRunnerState(paths);
  if (!state || state.pid === process.pid) return null;
  return /(^|\s)runner$/.test(commandOf(state.pid) ?? "") ? state : null;
}
