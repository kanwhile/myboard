import { readConfig, type Config, type ServiceManager } from "../cli/config.ts";
import type { Paths } from "../cli/paths.ts";
import { isAlive, launchdPid, runnerUnit, signalStop, startUnit, waitFor } from "../cli/service.ts";
import { readRunnerConfig, type RunnerConfig } from "./config.ts";
import { liveRunner, type RunnerState } from "./state.ts";

/**
 * The ตัวรันประจำเครื่อง as a user service (ADR-0007). It has its own launchd
 * label / systemd unit; nothing here ever addresses the board's service.
 */

/** A board installed on this machine (`config.json` written by `devboard setup`), or null. */
export function installedBoard(paths: Paths): Config | null {
  const config = readConfig(paths);
  return config.port && config.service && config.bin ? (config as Config) : null;
}

/**
 * Is this machine a runner machine? Then `start`, `stop`, `status`, `logs`,
 * `open`, `update` and `uninstall` are about the runner. An installed board
 * wins: `runner setup` moves the board's config aside when it converts a
 * machine, so both exist only when the owner saved a runner config by hand
 * (`--no-service`) on a board machine.
 */
export function runnerMachine(paths: Paths): RunnerConfig | null {
  return installedBoard(paths) ? null : readRunnerConfig(paths);
}

/** Is this the installed single-file binary (as opposed to `bun src/main.ts` from source)? */
export const compiled = () => Bun.main.startsWith("/$bunfs/");

/** How this very program was started. */
export function selfCommand(): string[] {
  return compiled() ? [process.execPath] : [process.execPath, Bun.main];
}

/** The service manager `runner setup` registered with; a config saved without a service runs as a plain process. */
export function managerOf(config: RunnerConfig): ServiceManager {
  return config.service === "launchd" || config.service === "systemd" ? config.service : "none";
}

/** What the service (or the background process) runs. */
export function runnerCommand(paths: Paths, config: RunnerConfig): string[] {
  const unit = runnerUnit(paths);
  // `bin` is recorded only for the installed binary; from source, run this program again.
  const bin = typeof config.bin === "string" ? [config.bin] : selfCommand();
  return [...bin, ...unit.args];
}

/** Start the runner and wait until it says it is up; null when it did not come up. */
export async function startRunner(paths: Paths, config: RunnerConfig, isUp: (state: RunnerState) => boolean = () => true) {
  startUnit(runnerUnit(paths), managerOf(config), runnerCommand(paths, config));
  return waitFor(async () => {
    const state = liveRunner(paths);
    return state && isUp(state) ? state : null;
  });
}

/** Stop the running runner (it closes its own tunnel) and wait for the process to be gone. */
export async function stopRunner(paths: Paths, config: RunnerConfig) {
  const pid = liveRunner(paths)?.pid;
  const manager = managerOf(config);
  const unit = runnerUnit(paths);
  if (manager !== "none") signalStop(unit, manager);
  else if (pid) process.kill(pid, "SIGTERM");
  const gone = await waitFor(async () => {
    if (pid && isAlive(pid)) return null;
    if (manager === "launchd" && launchdPid(unit.label) !== null) return null;
    return true;
  });
  if (!gone) throw new Error("runner did not stop in time");
}
