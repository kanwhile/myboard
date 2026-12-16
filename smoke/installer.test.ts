/**
 * Smoke test for the installer + `devboard` CLI (outside the HTTP seam,
 * ADR-0002). Builds real binaries for the host, then installs them into a
 * temporary HOME with a random port. Services are never registered:
 * DEVBOARD_SERVICE=none runs the board as a plain background process and we
 * only inspect the generated launchd / systemd file.
 *
 *   bun run smoke
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import pkg from "../package.json";

const root = resolve(import.meta.dir, "..");
const work = mkdtempSync(join(tmpdir(), "devboard-smoke-"));
const home = join(work, "home");
const oldDist = join(work, "dist-old");
const newDist = join(work, "dist-new");
const OLD_VERSION = "0.0.1";
const NEW_VERSION = pkg.version;
const bin = join(home, ".local/bin/devboard");
const isMac = process.platform === "darwin";
const serviceFile = isMac
  ? join(home, "Library/LaunchAgents/dev.devboard.plist")
  : join(home, ".config/systemd/user/devboard.service");

let release: ReturnType<typeof Bun.serve> | undefined;
let busy: { port: number; stop(force?: boolean): void } | undefined;

/** Env for every command: temp HOME, no Bun on PATH, no real service. */
function env(extra: Record<string, string> = {}): Record<string, string> {
  return {
    HOME: home,
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    DEVBOARD_SERVICE: "none",
    DEVBOARD_NO_BROWSER: "1",
    TMPDIR: tmpdir(),
    ...extra,
  };
}

/** Async so the fake Releases server in this process can answer meanwhile. */
async function run(cmd: string[], extra: Record<string, string> = {}, stdin?: string) {
  const proc = Bun.spawn(cmd, {
    env: env(extra),
    cwd: work,
    stdin: stdin === undefined ? "ignore" : new TextEncoder().encode(stdin),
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

const devboard = (args: string[], extra: Record<string, string> = {}, stdin?: string) =>
  run([bin, ...args], extra, stdin);

async function status() {
  const res = await devboard(["status", "--json"]);
  expect(res.err).toBe("");
  return JSON.parse(res.out);
}

function build(version: string, outdir: string) {
  const proc = Bun.spawnSync(
    [process.execPath, "run", join(root, "scripts/build.ts"), "--version", version, "--outdir", outdir],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (proc.exitCode !== 0) throw new Error(proc.stderr.toString());
}

beforeAll(() => {
  build(OLD_VERSION, oldDist);
  build(NEW_VERSION, newDist);
  // Serve the "new" build like GitHub Releases: /latest/download/<asset>.
  release = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const name = new URL(req.url).pathname.replace(/^\/latest\/download\//, "");
      const path = join(newDist, name);
      return existsSync(path) && !name.includes("/") ? new Response(Bun.file(path)) : new Response("no", { status: 404 });
    },
  });
  // Something else already holds the preferred port.
  busy = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
}, 120_000);

afterAll(async () => {
  if (existsSync(bin)) await devboard(["stop"]);
  release?.stop(true);
  busy?.stop(true);
  rmSync(work, { recursive: true, force: true });
});

test("the installer refuses a binary whose checksum does not match", async () => {
  const bad = join(work, "dist-bad");
  cpSync(oldDist, bad, { recursive: true });
  const sums = readFileSync(join(bad, "SHA256SUMS"), "utf8");
  writeFileSync(join(bad, "SHA256SUMS"), sums.replace(/^[0-9a-f]{8}/gm, "00000000"));

  const res = await run(["sh", join(bad, "install.sh"), "--file", bad]);

  expect(res.code).not.toBe(0);
  expect(res.err).toContain("checksum");
  expect(existsSync(bin)).toBe(false);
});

test("install from a local file picks a free port, writes the service file and starts the board", async () => {
  const res = await run(["sh", join(oldDist, "install.sh"), "--file", oldDist], {
    DEVBOARD_PORT: String(busy!.port),
  });

  expect(res.code).toBe(0);
  expect(existsSync(bin)).toBe(true);
  expect(res.out).toContain("PATH");
  const service = readFileSync(serviceFile, "utf8");
  expect(service).toContain(bin);
  expect(service).toContain("serve");
  expect(service).toContain(isMac ? "<key>KeepAlive</key>" : "Restart=on-failure");
});

test("status shows version, port, URL, data folder, service state and Agents", async () => {
  const s = await status();

  expect(s.version).toBe(OLD_VERSION);
  expect(s.running).toBe(true);
  expect(s.port).not.toBe(busy!.port);
  expect(s.url).toBe(`http://127.0.0.1:${s.port}`);
  expect(s.dataDir.startsWith(home)).toBe(true);
  expect(s.service).toBe("none");
  expect(s.agentsConnected).toBe(0);

  const text = (await devboard(["status"])).out;
  for (const part of [OLD_VERSION, s.url, s.dataDir, "Agent"]) expect(text).toContain(part);
});

test("the installed board answers the HTTP API and serves the page with its fonts", async () => {
  const { url } = await status();

  const created = await fetch(`${url}/api/projects`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: "SMOKE", name: "ระบบทดสอบ smoke" }),
  });
  expect(created.status).toBe(201);

  const html = await (await fetch(url)).text();
  const css = html.match(/href="([^"]+\.css)"/g)!.map((m) => m.slice(6, -1));
  const styles = (await Promise.all(css.map(async (c) => (await fetch(new URL(c, url))).text()))).join("");
  expect(styles).toContain("@font-face");
  expect(styles).toMatch(/url\((data:font\/woff2|[^)]*\.woff2)/);
});

test("the installed board serves the Web Awesome kit from the binary, not a CDN", async () => {
  const { url } = await status();

  const html = await (await fetch(url)).text();
  const assets = [...html.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)="([^"]+)"/g)].map((m) => m[1]!);
  expect(assets.every((a) => new URL(a, url).origin === url)).toBe(true);
  const bodies = await Promise.all(
    assets.map(async (a) => {
      const res = await fetch(new URL(a, url));
      expect(res.status).toBe(200);
      return res.text();
    }),
  );
  const bundle = bodies.join("\n");
  expect(["wa-button", "wa-dialog", "wa-select"].filter((tag) => !bundle.includes(`"${tag}"`))).toEqual([]);
  expect(bundle).toContain("--wa-color-brand-fill-loud");
});

test("stop, start and logs control the board", async () => {
  const { url } = await status();

  expect((await devboard(["stop"])).code).toBe(0);
  expect((await status()).running).toBe(false);
  await expect(fetch(`${url}/api/health`)).rejects.toThrow();

  expect((await devboard(["start"])).code).toBe(0);
  expect((await status()).running).toBe(true);
  expect((await devboard(["logs"])).out).toContain(url);
});

test("remote is off by default; enable pushes to the mirror, status shows the last push, disable deletes it", async () => {
  const seen: { method: string; path: string; body: any }[] = [];
  const mirror = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const text = await req.text();
      seen.push({ method: req.method, path: new URL(req.url).pathname, body: text ? JSON.parse(text) : null });
      return req.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json({ ok: true });
    },
  });
  try {
    expect((await status()).remote).toMatchObject({ enabled: false });
    expect((await devboard(["remote", "status"])).out).toContain("ปิด");

    const url = `http://127.0.0.1:${mirror.port}`;
    const on = await devboard(["remote", "enable", url, "--name", "Smoke-Mac"], { DEVBOARD_MIRROR_KEY: "smoke-key" });
    expect(on.code).toBe(0);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: "PUT", body: { machine: "Smoke-Mac", todos: [] } });

    const s = await status();
    expect(s.remote).toMatchObject({ enabled: true, url, machine: "Smoke-Mac", lastError: null });
    expect(s.remote.lastSuccessAt).toBeString();
    expect((await devboard(["status"])).out).toContain(url);

    const off = await devboard(["remote", "disable"]);
    expect(off.code).toBe(0);
    expect(seen.at(-1)).toMatchObject({ method: "DELETE", path: seen[0]!.path });
    expect((await status()).remote).toMatchObject({ enabled: false });
  } finally {
    mirror.stop(true);
  }
});

test("seed fills an empty database but refuses one that already has ระบบ unless --force", async () => {
  const db = join(work, "seed-check.sqlite");

  const first = await devboard(["seed"], { DEVBOARD_DB: db });
  expect(first.code).toBe(0);
  expect(first.out).toContain("seeded:");

  const again = await devboard(["seed"], { DEVBOARD_DB: db });
  expect(again.code).toBe(1);
  expect(again.err).toContain("--force");

  const forced = await devboard(["seed", "--force"], { DEVBOARD_DB: db });
  expect(forced.code).toBe(0);
  expect(forced.out).toContain("seed: nothing to add");
});

test("update compares with Releases, backs up the database, replaces the binary and keeps data", async () => {
  const res = await devboard(["update"], { DEVBOARD_RELEASE_URL: release!.url.href.replace(/\/$/, "") });

  expect(res.code).toBe(0);
  expect(res.out).toContain(`${OLD_VERSION} → ${NEW_VERSION}`);
  const s = await status();
  expect(s.version).toBe(NEW_VERSION);
  expect(s.running).toBe(true);
  expect(readdirSync(join(s.dataDir, "backups")).length).toBe(1);
  const project = await fetch(`${s.url}/api/projects/SMOKE`);
  expect(project.status).toBe(200);

  const again = await devboard(["update"], { DEVBOARD_RELEASE_URL: release!.url.href.replace(/\/$/, "") });
  expect(again.code).toBe(0);
  expect(again.out).toContain("ล่าสุดแล้ว");
});

test("uninstall removes the service and binary but keeps data unless confirmed", async () => {
  const { dataDir, dbPath } = await status();

  const res = await devboard(["uninstall"], {}, "n\n");

  expect(res.code).toBe(0);
  expect(existsSync(bin)).toBe(false);
  expect(existsSync(serviceFile)).toBe(false);
  expect(existsSync(dbPath)).toBe(true);
  expect(res.out).toContain(dataDir);
});

test("re-installing from Releases verifies the download and reuses the kept data and port", async () => {
  const before = JSON.parse(readFileSync(configFile(), "utf8"));

  const res = await run(["sh", join(newDist, "install.sh")], {
    DEVBOARD_RELEASE_URL: release!.url.href.replace(/\/$/, ""),
  });

  expect(res.code).toBe(0);
  expect(res.out).toContain("checksum ok");
  const s = await status();
  expect(s.version).toBe(NEW_VERSION);
  expect(s.port).toBe(before.port);
  expect((await fetch(`${s.url}/api/projects/SMOKE`)).status).toBe(200);
});

function configFile() {
  return isMac
    ? join(home, "Library/Application Support/devboard/config.json")
    : join(home, ".config/devboard/config.json");
}
