import type { Machine } from "../core/machine-domain.ts";
import { callBoard } from "../runner/client.ts";
import { boardOrigin, readRunnerConfig } from "../runner/config.ts";
import { HOSTNAME } from "../server.ts";
import { CliError } from "./commands.ts";
import { readConfig } from "./config.ts";
import { resolvePaths, type Paths } from "./paths.ts";
import { ourHealth } from "./service.ts";

/**
 * Which board a command on this machine talks to (ADR-0007):
 *
 *   1. `--board <url>`                      the board elsewhere, as this machine reaches it (SSH tunnel)
 *   2. the ตัวรันประจำเครื่อง config (`runner.json`)  the board that runner was set up for
 *   3. neither                              the board installed on this machine (`config.json`)
 *
 * Only (3) reads the board's own config or looks at its database path.
 */
export type BoardTarget = {
  /** Origin, no trailing slash. */
  base: string;
  mcpUrl: string;
  paths: Paths;
  /** The board is not this machine's own install (cases 1 and 2). */
  elsewhere: boolean;
  /** What the board calls this machine, when its runner is set up for this board; else null. */
  machine: string | null;
};

export async function resolveBoard(flag?: string): Promise<BoardTarget> {
  const paths = resolvePaths();
  const runner = readRunnerConfig(paths);

  let base: string;
  if (flag !== undefined) {
    const origin = boardOrigin(flag);
    if (!origin) throw new CliError(`--board ต้องเป็น URL ของบอร์ด เช่น http://127.0.0.1:4545 (ได้ "${flag}")`);
    base = origin;
  } else if (runner) {
    base = runner.board;
  } else {
    const { port } = readConfig(paths);
    if (!port) {
      throw new CliError(
        `ยังไม่ได้ติดตั้ง (ไม่พบ ${paths.configFile}) — รัน install.sh ก่อน หรือถ้าบอร์ดอยู่เครื่องอื่นใช้ --board <url>`,
      );
    }
    if (!(await ourHealth(paths, port))) throw new CliError("บอร์ดไม่ได้รันอยู่ — รัน `devboard start` ก่อน");
    base = `http://${HOSTNAME}:${port}`;
    return { base, mcpUrl: `${base}/mcp`, paths, elsewhere: false, machine: null };
  }

  await probe(base);
  let machine: string | null = null;
  if (runner && runner.board === base) {
    // `me`, not `heartbeat`: only the running runner may make this machine look connected.
    const me = await callBoard<{ machine: Machine }>(runner, "/api/runner/me", { method: "GET", timeoutMs: 5000 });
    if (me.ok) machine = me.data.machine.name;
    else console.error(`devboard: บอร์ดไม่บอกชื่อเครื่องนี้ (${me.message}) — ใช้ชื่อเครื่องของระบบแทน`);
  }
  return { base, mcpUrl: `${base}/mcp`, paths, elsewhere: true, machine };
}

/** What to say when the board elsewhere does not answer at `base`. */
export function unreachable(base: string): string {
  return `ต่อบอร์ดกลางที่ ${base} ไม่ได้ — ตรวจว่า SSH tunnel มาที่เครื่อง server เปิดอยู่ และบอร์ดที่เครื่อง server รันอยู่`;
}

/** The board elsewhere must answer before anything is created or written. */
async function probe(base: string) {
  let res: Response;
  try {
    res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) });
  } catch {
    throw new CliError(unreachable(base));
  }
  if (res.status === 403) {
    throw new CliError(
      `บอร์ดที่ ${base} ไม่รับคำขอจากที่อยู่นี้ — บอร์ดรับเฉพาะ 127.0.0.1; เปิด SSH tunnel มาที่เครื่อง server แล้วใช้ --board http://127.0.0.1:<พอร์ต>`,
    );
  }
  const health = (await res.json().catch(() => null)) as { version?: unknown } | null;
  if (!res.ok || typeof health?.version !== "string") {
    throw new CliError(`ที่ ${base} ไม่ใช่บอร์ด devboard — ตรวจว่า SSH tunnel ชี้ไปที่พอร์ตของบอร์ดที่เครื่อง server`);
  }
}
