import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { seedBoard } from "../seed.ts";
import { openDatabase } from "../db.ts";
import { DEFAULT_PORT, HOSTNAME, startServer } from "../server.ts";
import type { DisableResult, RemoteStatus } from "../core/remote.ts";
import { VERSION } from "../version.ts";
import { readRunnerConfig } from "../runner/config.ts";
import { readConfig, writeConfig, type Config, type ServiceManager } from "./config.ts";
import { resolvePaths, type Paths } from "./paths.ts";
import {
  detectManager,
  isRegistered,
  ourHealth,
  register,
  startBoard,
  stopBoard,
  unregister,
  waitFor,
  writeServiceFile,
} from "./service.ts";

/** Filled in by CI (`--repo`) so `update` knows where Releases live. */
declare const DEVBOARD_BUILD_REPO: string | undefined;
const REPO = typeof DEVBOARD_BUILD_REPO === "string" ? DEVBOARD_BUILD_REPO : "";

export class CliError extends Error {}

const urlFor = (port: number) => `http://${HOSTNAME}:${port}`;
const assetName = () => `devboard-${process.platform}-${process.arch}`;

/** Config of an installed board; commands other than `serve`/`setup` need one. */
function installed(paths: Paths): Config {
  const config = readConfig(paths);
  if (!config.port || !config.service || !config.bin) {
    if (readRunnerConfig(paths)) {
      throw new CliError("เครื่องนี้เป็นตัวรัน ไม่มีบอร์ดในเครื่อง — คำสั่งนี้ใช้ที่เครื่อง server (ดู devboard status)");
    }
    throw new CliError(`ยังไม่ได้ติดตั้ง (ไม่พบ ${paths.configFile}) — รัน install.sh ก่อน`);
  }
  return config as Config;
}

// --- serve -----------------------------------------------------------------------

/** Run the board server in the foreground (what the service runs). */
export function serve(args: string[]) {
  const paths = resolvePaths();
  const dbPath = resolve(process.env.DEVBOARD_DB ?? paths.dbPath);
  const port = Number(process.env.DEVBOARD_PORT ?? readConfig(paths).port ?? DEFAULT_PORT);

  if (args.includes("--seed")) {
    try {
      seed(args, dbPath);
    } catch (err) {
      if (!(err instanceof CliError)) throw err;
      console.warn(`devboard: ไม่ใส่ข้อมูลตัวอย่าง — ${err.message}`);
    }
  }

  const server = startServer({ dbPath, port });
  console.log(`Dev Command Center ${VERSION} → ${server.url}  (db: ${dbPath})`);

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, async () => {
      await server.stop();
      process.exit(0);
    });
  }
}

/**
 * `devboard seed [--force]`: sample ระบบ for trying the board out. A database
 * that already has ระบบ is real work; sample data would mix into it, so that
 * needs --force (samples whose code already exists are skipped either way).
 */
export function seed(args: string[] = [], dbPath = resolve(process.env.DEVBOARD_DB ?? resolvePaths().dbPath)) {
  const db = openDatabase(dbPath);
  try {
    const count = (db.query("SELECT COUNT(*) AS n FROM projects").get() as { n: number }).n;
    if (count > 0 && !args.includes("--force")) {
      throw new CliError(`ฐานข้อมูลมีระบบอยู่แล้ว ${count} ระบบ — ข้อมูลตัวอย่างจะปนกับงานจริง ถ้าตั้งใจให้ใช้ --force (${dbPath})`);
    }
    const added = seedBoard(db);
    console.log(added.length ? `seeded: ${added.join(", ")}` : "seed: nothing to add");
  } finally {
    db.close();
  }
}

// --- setup (run by install.sh) ------------------------------------------------------

function portIsFree(port: number): boolean {
  try {
    const listener = Bun.listen({ hostname: HOSTNAME, port, socket: { data() {} } });
    listener.stop(true);
    return true;
  } catch {
    return false;
  }
}

function freePort(): number {
  const listener = Bun.listen({ hostname: HOSTNAME, port: 0, socket: { data() {} } });
  const port = listener.port;
  listener.stop(true);
  return port;
}

export async function setup() {
  const paths = resolvePaths();
  const previous = readConfig(paths);

  // A machine is a board or a runner, never both (ADR-0007).
  const runnerConfig = readRunnerConfig(paths);
  if (runnerConfig?.service) {
    throw new CliError(
      "เครื่องนี้ติดตั้งเป็นตัวรันอยู่ — อัปเดตด้วย install.sh --runner หรือ devboard update; ถ้าจะเปลี่ยนเป็นบอร์ด รัน devboard uninstall ก่อน",
    );
  }
  if (runnerConfig) {
    renameSync(paths.runnerConfigFile, `${paths.runnerConfigFile}.old`);
    console.log(`เครื่องนี้เคยตั้งเป็นตัวรัน — ย้ายการตั้งค่าเดิมไปที่ ${paths.runnerConfigFile}.old`);
  }

  // Re-install: stop the old board first so its port can be reused.
  if (previous.port && previous.service && previous.bin) await stopBoard(paths, previous as Config);

  const service = (process.env.DEVBOARD_SERVICE as ServiceManager | undefined) || detectManager(paths);
  if (!["launchd", "systemd", "none"].includes(service)) throw new CliError(`DEVBOARD_SERVICE ไม่รู้จัก: ${service}`);

  const preferred = Number(process.env.DEVBOARD_PORT || previous.port || DEFAULT_PORT);
  const port = portIsFree(preferred) ? preferred : freePort();
  if (port !== preferred) console.log(`พอร์ต ${preferred} ถูกใช้อยู่ → ใช้พอร์ต ${port} แทน (บันทึกไว้ใน config)`);

  const config: Config = { port, service, bin: process.execPath };
  mkdirSync(paths.dataDir, { recursive: true });
  mkdirSync(dirname(paths.logFile), { recursive: true });
  writeConfig(paths, config);
  writeServiceFile(paths, config.bin);
  register(service);

  startBoard(paths, config);
  const health = await waitFor(() => ourHealth(paths, port));
  if (!health) throw new CliError(`บอร์ดไม่ขึ้น — ดู log: ${paths.logFile}`);

  console.log(`Dev Command Center ${health.version} พร้อมแล้ว → ${urlFor(port)}`);
  console.log(`ข้อมูล: ${paths.dataDir}`);
  console.log(`service: ${service === "none" ? "background process (ไม่มี service manager)" : service}`);
  openBrowser(urlFor(port));
}

// --- start / stop / status / open / logs -----------------------------------------------

export async function start() {
  const paths = resolvePaths();
  const config = installed(paths);
  if (await ourHealth(paths, config.port)) {
    console.log(`บอร์ดรันอยู่แล้ว → ${urlFor(config.port)}`);
    return;
  }
  startBoard(paths, config);
  if (!(await waitFor(() => ourHealth(paths, config.port)))) {
    throw new CliError(`บอร์ดไม่ขึ้น — ดู log: ${paths.logFile}`);
  }
  console.log(`บอร์ดรันแล้ว → ${urlFor(config.port)}`);
}

export async function stop() {
  const paths = resolvePaths();
  const config = installed(paths);
  if (!(await ourHealth(paths, config.port))) {
    console.log("บอร์ดไม่ได้รันอยู่");
    return;
  }
  await stopBoard(paths, config);
  console.log("หยุดบอร์ดแล้ว");
}

export async function status(args: string[]) {
  const paths = resolvePaths();
  const config = installed(paths);
  const health = await ourHealth(paths, config.port);
  const info = {
    version: VERSION,
    serverVersion: health?.version ?? null,
    running: health !== null,
    port: config.port,
    url: urlFor(config.port),
    dataDir: paths.dataDir,
    dbPath: paths.dbPath,
    configFile: paths.configFile,
    logFile: paths.logFile,
    service: config.service,
    serviceFile: paths.serviceFile,
    serviceRegistered: isRegistered(config.service),
    schemaVersion: health?.schemaVersion ?? null,
    agentsConnected: health?.agentsConnected ?? null,
    remote: health ? await getRemote(config.port) : null,
  };
  if (args.includes("--json")) {
    console.log(JSON.stringify(info, null, 2));
    return;
  }
  const serviceLine =
    config.service === "none"
      ? "none (background process)"
      : `${config.service} (${info.serviceRegistered ? "ลงทะเบียนแล้ว" : "ยังไม่ลงทะเบียน"}) — ${paths.serviceFile}`;
  console.log(
    [
      `devboard ${VERSION}${health && health.version !== VERSION ? ` (server ${health.version})` : ""}`,
      `สถานะ:      ${health ? "กำลังรัน" : "หยุดอยู่"}`,
      `URL:        ${info.url}`,
      `พอร์ต:      ${config.port}`,
      `ข้อมูล:     ${paths.dataDir}`,
      `config:     ${paths.configFile}`,
      `log:        ${paths.logFile}`,
      `service:    ${serviceLine}`,
      `schema:     ${info.schemaVersion ?? "—"}`,
      `Agent ที่เชื่อมอยู่: ${info.agentsConnected ?? "— (บอร์ดไม่ได้รัน)"}`,
      `กระจก todo: ${info.remote ? describeRemote(info.remote) : "— (บอร์ดไม่ได้รัน)"}`,
    ].join("\n"),
  );
}

// --- remote (กระจก todo, ADR-0003) ------------------------------------------------------

async function getRemote(port: number): Promise<RemoteStatus | null> {
  try {
    const res = await fetch(`${urlFor(port)}/api/remote`, { signal: AbortSignal.timeout(2000) });
    return res.ok ? ((await res.json()) as RemoteStatus) : null;
  } catch {
    return null;
  }
}

function describeRemote(r: RemoteStatus): string {
  if (!r.enabled) return "ปิด (เปิดด้วย devboard remote enable <url>)";
  const parts = [`เปิด → ${r.url} (เครื่อง: ${r.machine})`];
  parts.push(`ส่งสำเร็จล่าสุด: ${r.lastSuccessAt ?? "ยังไม่เคย"}`);
  if (r.lastError) parts.push(`ครั้งล่าสุดไม่สำเร็จ (${r.lastAttemptAt}): ${r.lastError} — จะลองใหม่เอง`);
  return parts.join(" · ");
}

function option(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

/** `devboard remote enable <url> | disable | status` — talks to the running board on loopback. */
export async function remote(args: string[]) {
  const paths = resolvePaths();
  const config = installed(paths);
  const [sub, ...rest] = args;
  if (!(await ourHealth(paths, config.port))) throw new CliError("บอร์ดไม่ได้รัน — devboard start ก่อน");
  const call = async (path: string, body: unknown) => {
    const res = await fetch(`${urlFor(config.port)}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as any;
    if (!res.ok) throw new CliError(json.error?.message ?? `HTTP ${res.status}`);
    return json;
  };

  switch (sub) {
    case "enable": {
      const url = rest.find((a, i) => !a.startsWith("--") && !rest[i - 1]?.startsWith("--"));
      if (!url) throw new CliError("ใช้: devboard remote enable <url> [--name <ชื่อเครื่อง>]  (ENROLL_KEY จาก DEVBOARD_MIRROR_KEY หรือ --key)");
      const enrollKey =
        option(rest, "--key") ?? process.env.DEVBOARD_MIRROR_KEY ?? prompt("ENROLL_KEY ของกระจก:")?.trim() ?? "";
      const machine = option(rest, "--name");
      const status = (await call("/api/remote/enable", { url, enrollKey, ...(machine ? { machine } : {}) })) as RemoteStatus;
      console.log(`เปิดกระจก todo แล้ว → ${status.url} (เครื่อง: ${status.machine}) — ส่งครั้งแรกสำเร็จ`);
      return;
    }
    case "disable": {
      const result = (await call("/api/remote/disable", {})) as DisableResult;
      if (result.deleted) console.log("ปิดกระจก todo แล้ว และลบข้อมูลของบอร์ดนี้ที่กระจกแล้ว");
      else if (result.deleteError) console.log(`ปิดกระจก todo แล้ว แต่สั่งลบที่กระจกไม่สำเร็จ: ${result.deleteError}`);
      else console.log("กระจก todo ปิดอยู่แล้ว");
      return;
    }
    case "status":
    case undefined: {
      const status = await getRemote(config.port);
      if (rest.includes("--json")) console.log(JSON.stringify(status, null, 2));
      else console.log(`กระจก todo: ${status ? describeRemote(status) : "—"}`);
      return;
    }
    default:
      throw new CliError(`ไม่รู้จักคำสั่ง remote ${sub} — ใช้ enable <url> | disable | status`);
  }
}

export function openBrowser(url: string) {
  if (process.env.DEVBOARD_NO_BROWSER) return;
  const opener = process.platform === "darwin" ? "open" : "xdg-open";
  try {
    Bun.spawn([opener, url], { stdout: "ignore", stderr: "ignore" }).unref();
  } catch {
    // No opener available; the URL is printed anyway.
  }
}

export function open() {
  const config = installed(resolvePaths());
  console.log(urlFor(config.port));
  openBrowser(urlFor(config.port));
}

export async function logs(args: string[], logFile = resolvePaths().logFile) {
  const paths = { logFile };
  if (!existsSync(paths.logFile)) {
    console.log(`ยังไม่มี log (${paths.logFile})`);
    return;
  }
  if (args.includes("-f") || args.includes("--follow")) {
    const tail = Bun.spawn(["tail", "-n", "50", "-f", paths.logFile], { stdout: "inherit", stderr: "inherit" });
    await tail.exited;
    return;
  }
  const n = Number(args[args.indexOf("-n") + 1]) || 50;
  const lines = readFileSync(paths.logFile, "utf8").trimEnd().split("\n");
  console.log(lines.slice(-n).join("\n"));
}

// --- update ----------------------------------------------------------------------------

function newer(a: string, b: string): boolean {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}

function verifyChecksum(file: string, sums: string, asset: string) {
  const line = sums.split("\n").find((l) => l.trim().split(/\s+\*?/)[1] === asset);
  const expected = line?.trim().split(/\s+/)[0];
  if (!expected) throw new CliError(`ไม่พบ checksum ของ ${asset}`);
  const actual = createHash("sha256").update(readFileSync(file)).digest("hex");
  if (actual !== expected) throw new CliError(`checksum ไม่ตรง (${asset}) — ยกเลิกการอัปเดต`);
}

async function download(url: string): Promise<Response> {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new CliError(`ดาวน์โหลดไม่สำเร็จ: ${url} (${res.status})`);
  return res;
}

function releaseBase(): string {
  const base = process.env.DEVBOARD_RELEASE_URL || (REPO && `https://github.com/${REPO}/releases`);
  if (!base) throw new CliError("ไม่รู้ที่อยู่ Releases — ตั้ง DEVBOARD_RELEASE_URL หรือใช้ `devboard update --file <binary>`");
  return base.replace(/\/$/, "");
}

/** `VACUUM INTO` gives a consistent copy even while the board is running. */
function backupDatabase(paths: Paths, fromVersion: string): string | null {
  if (!existsSync(paths.dbPath)) return null;
  mkdirSync(paths.backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const target = join(paths.backupDir, `devboard-${fromVersion}-${stamp}.sqlite`);
  const db = new Database(paths.dbPath);
  try {
    db.run("VACUUM INTO ?", [target]);
  } finally {
    db.close();
  }
  return target;
}

/**
 * Fetch (or copy) and verify the new binary next to `bin` without replacing it yet.
 * Null when there is nothing newer; the caller stops what runs, renames `staged` over `bin`, and starts again.
 */
export async function stageUpdate(args: string[], bin: string): Promise<{ latest: string; staged: string } | null> {
  const force = args.includes("--force");
  const fileIdx = args.indexOf("--file");
  const staged = join(dirname(bin), ".devboard.update");

  let latest: string;
  if (fileIdx >= 0) {
    const file = resolve(args[fileIdx + 1] ?? "");
    if (!existsSync(file)) throw new CliError(`ไม่พบไฟล์: ${file}`);
    const sums = join(dirname(file), "SHA256SUMS");
    if (existsSync(sums)) verifyChecksum(file, readFileSync(sums, "utf8"), basename(file));
    else console.log(`warning: ไม่มี SHA256SUMS ข้าง ${file} — ไม่ได้ตรวจ checksum`);
    writeFileSync(staged, readFileSync(file), { mode: 0o755 });
    const probe = Bun.spawnSync([staged, "version"]);
    latest = probe.stdout.toString().trim().replace(/^devboard\s+/, "");
    if (probe.exitCode !== 0 || !latest) {
      rmSync(staged, { force: true });
      throw new CliError(`${file} ไม่ใช่ binary ของ devboard สำหรับเครื่องนี้`);
    }
  } else {
    const base = releaseBase();
    latest = (await (await download(`${base}/latest/download/VERSION`)).text()).trim();
    if (!newer(latest, VERSION) && !force) {
      console.log(`devboard ${VERSION} เป็นเวอร์ชันล่าสุดแล้ว`);
      return null;
    }
    const asset = assetName();
    const sums = await (await download(`${base}/latest/download/SHA256SUMS`)).text();
    writeFileSync(staged, new Uint8Array(await (await download(`${base}/latest/download/${asset}`)).arrayBuffer()), {
      mode: 0o755,
    });
    try {
      verifyChecksum(staged, sums, asset);
    } catch (err) {
      rmSync(staged, { force: true });
      throw err;
    }
  }

  if (!newer(latest, VERSION) && !force) {
    rmSync(staged, { force: true });
    console.log(`devboard ${VERSION} เป็นเวอร์ชันล่าสุดแล้ว (ไฟล์เป็น ${latest})`);
    return null;
  }
  chmodSync(staged, 0o755);
  return { latest, staged };
}

export async function update(args: string[]) {
  const paths = resolvePaths();
  const config = installed(paths);
  const next = await stageUpdate(args, config.bin);
  if (!next) return;
  const { latest, staged } = next;

  console.log(`อัปเดต devboard ${VERSION} → ${latest}`);
  const backup = backupDatabase(paths, VERSION);
  if (backup) console.log(`สำรองฐานข้อมูลไว้ที่ ${backup}`);

  const wasRunning = (await ourHealth(paths, config.port)) !== null;
  if (wasRunning) await stopBoard(paths, config);
  renameSync(staged, config.bin);

  // The new binary runs schema migrations when it starts.
  startBoard(paths, config);
  const health = await waitFor(async () => {
    const h = await ourHealth(paths, config.port);
    return h && h.version === latest ? h : null;
  });
  if (!health) throw new CliError(`อัปเดตแล้วแต่บอร์ดไม่ขึ้น — ดู log: ${paths.logFile} (สำรองไว้ที่ ${backup})`);
  console.log(`อัปเดตเสร็จ → ${urlFor(config.port)} (schema ${health.schemaVersion})`);
}

// --- uninstall ---------------------------------------------------------------------------

export async function uninstall(args: string[]) {
  const paths = resolvePaths();
  const config = installed(paths);

  if (await ourHealth(paths, config.port)) await stopBoard(paths, config);
  unregister(paths, config.service);
  rmSync(config.bin, { force: true });
  console.log(`ถอน service และ ${config.bin} แล้ว`);

  const purge =
    args.includes("--purge") ||
    /^y(es)?$/i.test((prompt(`ลบข้อมูลทั้งหมดด้วยไหม (${paths.dataDir})? [y/N]`) ?? "").trim());
  if (purge) {
    for (const path of [paths.dataDir, dirname(paths.configFile), dirname(paths.logFile)]) {
      rmSync(path, { recursive: true, force: true });
    }
    console.log("ลบข้อมูลแล้ว");
  } else {
    console.log(`เก็บข้อมูลไว้ที่ ${paths.dataDir} — ลบเองได้ถ้าไม่ใช้แล้ว; ติดตั้งใหม่จะใช้ข้อมูลเดิม`);
  }
}
