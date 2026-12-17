/**
 * Smoke test for restarting under launchd. A fake `launchctl` comes first on
 * PATH, so the real service manager is never touched. Like launchd, it ignores
 * `kickstart` while the old job is alive, and here the job outlives its HTTP
 * port by a moment — the gap in which `update` used to lose the restart.
 *
 *   bun run smoke
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const work = mkdtempSync(join(tmpdir(), "devboard-service-"));
const home = join(work, "home");
const fakeBin = join(work, "fake-bin");
const bin = join(home, ".local/bin/devboard");
const isMac = process.platform === "darwin";

const FAKE_LAUNCHCTL = `#!/bin/sh
S="${work}"
alive() { [ -f "$S/$1" ] && kill -0 "$(cat "$S/$1")" 2>/dev/null; }
launch() {
  ( "${bin}" serve & echo $! > "$S/board"; wait; sleep 2 ) >/dev/null 2>&1 &
  echo $! > "$S/job"
}
case "$1" in
  print)
    [ -f "$S/loaded" ] || exit 113
    if alive job; then printf '\\tstate = running\\n\\tpid = %s\\n' "$(cat "$S/job")"
    else printf '\\tstate = not running\\n'; fi ;;
  bootstrap) touch "$S/loaded"; launch ;;
  kickstart) alive job || launch ;;
  kill) alive board && kill -TERM "$(cat "$S/board")" ;;
  bootout) alive board && kill -TERM "$(cat "$S/board")"; rm -f "$S/loaded" ;;
esac
`;

async function run(cmd: string[]) {
  const proc = Bun.spawn(cmd, {
    env: {
      HOME: home,
      PATH: `${fakeBin}:/usr/bin:/bin:/usr/sbin:/sbin`,
      DEVBOARD_SERVICE: "launchd",
      DEVBOARD_NO_BROWSER: "1",
      TMPDIR: tmpdir(),
    },
    cwd: work,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, out, err };
}

function build(version: string) {
  const outdir = join(work, `dist-${version}`);
  const proc = Bun.spawnSync(
    [process.execPath, "run", join(root, "scripts/build.ts"), "--version", version, "--outdir", outdir],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
  return outdir;
}

let oldDist: string;
let newDist: string;

beforeAll(() => {
  if (!isMac) return;
  mkdirSync(fakeBin, { recursive: true });
  writeFileSync(join(fakeBin, "launchctl"), FAKE_LAUNCHCTL, { mode: 0o755 });
  oldDist = build("0.0.1");
  newDist = build("0.0.2");
}, 120_000);

afterAll(async () => {
  if (isMac) await run([join(fakeBin, "launchctl"), "bootout"]);
  rmSync(work, { recursive: true, force: true });
});

test.if(isMac)(
  "update restarts the board even when the old process outlives its port",
  async () => {
    const installed = await run(["sh", join(oldDist, "install.sh"), "--file", oldDist]);
    expect(installed.err).toBe("");
    expect(installed.code).toBe(0);

    const updated = await run([bin, "update", "--file", join(newDist, `devboard-${process.platform}-${process.arch}`)]);

    expect(updated.err).toBe("");
    expect(updated.code).toBe(0);
    const status = JSON.parse((await run([bin, "status", "--json"])).out);
    expect(status).toMatchObject({ running: true, version: "0.0.2", service: "launchd" });
  },
  60_000,
);
