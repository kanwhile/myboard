import { parseArgs } from "node:util";
import { CliError } from "../cli/commands.ts";
import { resolvePaths } from "../cli/paths.ts";
import type { Machine } from "../core/machine-domain.ts";
import { VERSION } from "../version.ts";
import { callBoard, type RunnerReply } from "./client.ts";
import { boardOrigin, readRunnerConfig, writeRunnerConfig, type RunnerConfig } from "./config.ts";
import { HEARTBEAT_MS } from "./protocol.ts";

/**
 * `devboard runner …` — the ตัวรันประจำเครื่อง (ADR-0007). It only ever calls
 * out to the board; it has no database and never touches the board's own
 * config, database or service on this machine.
 */

const USAGE = "ใช้: devboard runner setup --board <url> --token <token> [--no-check] | devboard runner";
const RETRY_MS = 5000;

type Beat = { machine: Machine; protocol: number };

export async function runner(args: string[]) {
  const [sub, ...rest] = args;
  if (sub === undefined) return run();
  if (sub === "setup") return setup(rest);
  throw new CliError(`ไม่รู้จักคำสั่ง runner ${sub}\n${USAGE}`);
}

/** Why the board did not accept this runner, in the owner's words. */
function explain(reply: Extract<RunnerReply<unknown>, { ok: false }>, board: string): string {
  switch (reply.reason) {
    case "unreachable":
      return `ต่อบอร์ดไม่ได้ที่ ${board} (${reply.message}) — ตรวจว่าบอร์ดที่เครื่อง server รันอยู่ และ SSH tunnel มาที่เครื่องนี้เปิดอยู่`;
    case "unauthorized":
      return `บอร์ดไม่รับ token ของเครื่องนี้ (ผิด หรือเครื่องถูกถอดแล้ว) — ที่เครื่อง server รัน devboard machine add <ชื่อ> แล้วรัน devboard runner setup ที่เครื่องนี้ใหม่`;
    case "protocol":
      return reply.message;
    default:
      return `บอร์ดปฏิเสธ (HTTP ${reply.status}): ${reply.message}`;
  }
}

// --- setup ---------------------------------------------------------------------------

async function setup(args: string[]) {
  let values: { board?: string; token?: string; "no-check"?: boolean };
  try {
    ({ values } = parseArgs({
      args,
      options: { board: { type: "string" }, token: { type: "string" }, "no-check": { type: "boolean" } },
    }));
  } catch (err) {
    throw new CliError(`${err instanceof Error ? err.message : err}\n${USAGE}`);
  }
  if (!values.board || !values.token) throw new CliError(USAGE);
  const board = boardOrigin(values.board);
  if (!board) throw new CliError(`--board ต้องเป็น URL ของบอร์ด เช่น http://127.0.0.1:4545 (ได้ "${values.board}")`);

  const paths = resolvePaths();
  const config: RunnerConfig = { ...readRunnerConfig(paths), board, token: values.token };

  let name: string | null = null;
  if (!values["no-check"]) {
    // Asking who we are does not make the machine look connected; only the running runner does.
    const reply = await callBoard<Beat>(config, "/api/runner/me", { method: "GET", timeoutMs: 5000 });
    if (!reply.ok) {
      const hint = reply.reason === "unreachable" ? " (หรือใช้ --no-check เพื่อบันทึกโดยยังไม่ตรวจ)" : "";
      throw new CliError(`${explain(reply, board)}${hint} — ยังไม่ได้บันทึกอะไร`);
    }
    name = reply.data.machine.name;
  }

  writeRunnerConfig(paths, config);
  console.log(
    [
      name ? `ตั้งค่าตัวรันของเครื่อง ${name} แล้ว — บอร์ด ${board}` : `บันทึกการตั้งค่าตัวรันแล้ว (ยังไม่ได้ตรวจกับบอร์ด) — บอร์ด ${board}`,
      `  config: ${paths.runnerConfigFile}`,
      "  รัน `devboard runner` ค้างไว้เพื่อให้เครื่องนี้ต่ออยู่กับบอร์ด",
    ].join("\n"),
  );
}

// --- run -----------------------------------------------------------------------------

function ms(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const log = (text: string) => console.log(`${new Date().toISOString()} ${text}`);

/** Stay up and keep this machine "ต่ออยู่" on the board. Nothing the board answers makes it exit. */
async function run() {
  const paths = resolvePaths();
  const config = readRunnerConfig(paths);
  if (!config) {
    throw new CliError(
      `ยังไม่ได้ตั้งค่าตัวรันของเครื่องนี้ (ไม่พบ ${paths.runnerConfigFile}) — รัน devboard runner setup --board <url> --token <token> ก่อน`,
    );
  }
  const heartbeatMs = ms("DEVBOARD_RUNNER_HEARTBEAT_MS", HEARTBEAT_MS);
  const retryMs = ms("DEVBOARD_RUNNER_RETRY_MS", RETRY_MS);

  const stopping = new AbortController();
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => stopping.abort());
  const sleep = (delay: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(done, delay);
      function done() {
        clearTimeout(timer);
        stopping.signal.removeEventListener("abort", done);
        resolve();
      }
      stopping.signal.addEventListener("abort", done);
    });

  log(`devboard runner ${VERSION} — บอร์ด ${config.board}`);
  /** The last thing logged about the connection, so a long outage is one line, not thousands. */
  let said = "";
  let failures = 0;
  while (!stopping.signal.aborted) {
    const reply = await callBoard<Beat>(config, "/api/runner/heartbeat", { signal: stopping.signal });
    if (stopping.signal.aborted) break;
    if (reply.ok) {
      const line = `ต่อบอร์ดแล้ว — เครื่อง ${reply.data.machine.name}`;
      if (said !== line) log((said = line));
      failures = 0;
      await sleep(heartbeatMs);
    } else {
      const line = `${explain(reply, config.board)} — จะลองใหม่เอง`;
      if (said !== line) log((said = line));
      // Back off to 6x (30 s by default) while it keeps failing.
      await sleep(retryMs * Math.min(6, 2 ** failures++));
    }
  }
  log("ตัวรันหยุดแล้ว");
}
