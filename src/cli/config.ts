import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Paths } from "./paths.ts";

/** How this board is run: a real user service, or a plain background process. */
export type ServiceManager = "launchd" | "systemd" | "none";

/** `config.json` in the user's config folder; written by `devboard setup`. */
export type Config = {
  port: number;
  service: ServiceManager;
  /** The installed binary the service runs. */
  bin: string;
};

export function readConfig(paths: Paths): Partial<Config> {
  if (!existsSync(paths.configFile)) return {};
  try {
    return JSON.parse(readFileSync(paths.configFile, "utf8"));
  } catch {
    return {};
  }
}

export function writeConfig(paths: Paths, config: Config) {
  mkdirSync(dirname(paths.configFile), { recursive: true });
  writeFileSync(paths.configFile, JSON.stringify(config, null, 2) + "\n");
}
