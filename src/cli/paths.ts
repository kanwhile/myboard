import { join } from "node:path";

export type ServiceKind = "launchd" | "systemd";

/** Where an installed board lives. Everything is under the user's HOME — no sudo. */
export type Paths = {
  home: string;
  binDir: string;
  /** Default binary location (`setup` records the real one in config). */
  binFile: string;
  dataDir: string;
  dbPath: string;
  backupDir: string;
  configFile: string;
  /** Config of this machine's ตัวรันประจำเครื่อง (ADR-0007); next to `configFile`, separate from it. */
  runnerConfigFile: string;
  logFile: string;
  /** The service kind this OS uses and where its file goes. */
  serviceKind: ServiceKind;
  serviceFile: string;
};

export const LAUNCHD_LABEL = "dev.devboard";
export const SYSTEMD_UNIT = "devboard.service";

/**
 * macOS: ~/Library/Application Support/devboard (data + config), ~/Library/Logs/devboard.
 * Linux: XDG data / config / state folders.
 */
export function resolvePaths(env: NodeJS.ProcessEnv = process.env, platform = process.platform): Paths {
  const home = env.HOME;
  if (!home) throw new Error("HOME is not set");
  const binDir = env.DEVBOARD_BIN_DIR || join(home, ".local/bin");

  if (platform === "darwin") {
    const dataDir = join(home, "Library/Application Support/devboard");
    return {
      home,
      binDir,
      binFile: join(binDir, "devboard"),
      dataDir,
      dbPath: join(dataDir, "devboard.sqlite"),
      backupDir: join(dataDir, "backups"),
      configFile: join(dataDir, "config.json"),
      runnerConfigFile: join(dataDir, "runner.json"),
      logFile: join(home, "Library/Logs/devboard/devboard.log"),
      serviceKind: "launchd",
      serviceFile: join(home, "Library/LaunchAgents", `${LAUNCHD_LABEL}.plist`),
    };
  }

  const dataHome = env.XDG_DATA_HOME || join(home, ".local/share");
  const configHome = env.XDG_CONFIG_HOME || join(home, ".config");
  const stateHome = env.XDG_STATE_HOME || join(home, ".local/state");
  const dataDir = join(dataHome, "devboard");
  return {
    home,
    binDir,
    binFile: join(binDir, "devboard"),
    dataDir,
    dbPath: join(dataDir, "devboard.sqlite"),
    backupDir: join(dataDir, "backups"),
    configFile: join(configHome, "devboard/config.json"),
    runnerConfigFile: join(configHome, "devboard/runner.json"),
    logFile: join(stateHome, "devboard/devboard.log"),
    serviceKind: "systemd",
    serviceFile: join(configHome, "systemd/user", SYSTEMD_UNIT),
  };
}
