import { createHash } from "node:crypto";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { VERSION } from "../version.ts";
import { resolvePaths } from "./paths.ts";

/**
 * CLI pieces both the board commands and the runner use. Nothing here may
 * import the server, the database or Board Core that owns it: the runner
 * reaches the board only over HTTP (ADR-0007, test/runner-boundary.test.ts).
 */

/** Filled in by CI (`--repo`) so `update` knows where Releases live. */
declare const DEVBOARD_BUILD_REPO: string | undefined;
const REPO = typeof DEVBOARD_BUILD_REPO === "string" ? DEVBOARD_BUILD_REPO : "";

export class CliError extends Error {}

const assetName = () => `devboard-${process.platform}-${process.arch}`;

export function openBrowser(url: string) {
  if (process.env.DEVBOARD_NO_BROWSER) return;
  const opener = process.platform === "darwin" ? "open" : "xdg-open";
  try {
    Bun.spawn([opener, url], { stdout: "ignore", stderr: "ignore" }).unref();
  } catch {
    // No opener available; the URL is printed anyway.
  }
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
