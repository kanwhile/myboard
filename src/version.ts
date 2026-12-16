import pkg from "../package.json";

/** Set by `scripts/build.ts` via `--define`; falls back to package.json in dev. */
declare const DEVBOARD_BUILD_VERSION: string | undefined;

export const VERSION: string =
  typeof DEVBOARD_BUILD_VERSION === "string" ? DEVBOARD_BUILD_VERSION : pkg.version;
