import { mkdirSync, renameSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { CliError } from "../cli/common.ts";
import type { ServiceManager } from "../cli/config.ts";
import { resolvePaths, type Paths } from "../cli/paths.ts";
import { detectManager, ourHealth, register, runnerUnit, startBoard, stopBoard, unregister, waitFor, writeUnitFile } from "../cli/service.ts";
import { START_GRACE_MS, WATCH_POLL_MS } from "../core/launcher.ts";
import type { Machine } from "../core/machine-domain.ts";
import { VERSION } from "../version.ts";
import { callBoard, type RunnerReply } from "./client.ts";
import { boardOrigin, readRunnerConfig, writeRunnerConfig, type RunnerConfig } from "./config.ts";
import { cleanUp } from "./cleanup.ts";
import { handleJob, resumeRuns, stopRuns, type JobContext } from "./jobs.ts";
import { POLL_HOLD_MS } from "../core/runner-protocol.ts";
import { announceRepos, repo } from "./repos.ts";
import { compiled, installedBoard, runnerCommand, startRunner, stopRunner } from "./service.ts";
import { clearRunnerState, commandOf, liveRunner, readRunnerState, writeRunnerState, type RunnerState } from "./state.ts";
import { forwardSpec, localPort, openTunnel, sshOf, validTarget, type SshConfig } from "./tunnel.ts";

/**
 * `devboard runner …` — the ตัวรันประจำเครื่อง (ADR-0007). It only ever calls
 * out to the board and has no database. `setup` leaves a board installed on
 * this machine alone unless the owner agrees to turn the machine into a runner
 * (then the board stops; its database stays).
 */

const USAGE = [
  "ใช้: devboard runner setup --board <url> --token <token> [--ssh <user@host> [--port <พอร์ตของบอร์ดที่เครื่อง server>]]",
  "                          [--no-ssh] [--no-check] [--no-service] [--yes]",
  "     devboard runner repo add <รหัสระบบ> <path> | list [--json] | remove <รหัสระบบ>",
  "     devboard runner",
].join("\n");
const RETRY_MS = 5000;
/** How often to ask which merged Tickets' worktrees to remove (also on every (re)connect). */
const CLEANUP_MS = 10 * 60_000;

type Beat = { machine: Machine; protocol: number };
type Poll = { job: unknown; stop?: unknown; machine: Machine };

export async function runner(args: string[]) {
  const [sub, ...rest] = args;
  if (sub === undefined) return run();
  if (sub === "setup") return setup(rest);
  if (sub === "repo") return repo(rest);
  throw new CliError(`ไม่รู้จักคำสั่ง runner ${sub}\n${USAGE}`);
}

/** Why the board did not accept this runner, in the owner's words. */
export function explain(reply: Extract<RunnerReply<unknown>, { ok: false }>, board: string): string {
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

type SetupFlags = {
  board?: string;
  token?: string;
  ssh?: string;
  port?: string;
  "no-ssh"?: boolean;
  "no-check"?: boolean;
  "no-service"?: boolean;
  yes?: boolean;
};

/** Ask the board who this machine is; with a tunnel configured, through a tunnel opened just for the question. */
async function check(config: RunnerConfig, ssh: SshConfig | null): Promise<RunnerReply<Beat>> {
  const ask = (timeoutMs: number) => callBoard<Beat>(config, "/api/runner/me", { method: "GET", timeoutMs });
  if (!ssh) return ask(5000);
  const tunnel = openTunnel(config.board, ssh);
  if (!tunnel) return { ok: false, reason: "unreachable", message: "ไม่พบคำสั่ง ssh ในเครื่องนี้" };
  try {
    let ended: string | null = null;
    void tunnel.ended.then((why) => (ended = why));
    const end = Date.now() + 15_000;
    for (;;) {
      const reply = await ask(2000);
      if (reply.ok || reply.reason !== "unreachable") return reply;
      if (ended !== null) {
        return { ok: false, reason: "unreachable", message: `เปิด SSH tunnel ไป ${ssh.target} ไม่ได้: ${ended}` };
      }
      if (Date.now() > end) return reply;
      await Bun.sleep(150);
    }
  } finally {
    tunnel.close();
    await tunnel.ended;
  }
}

async function setup(args: string[]) {
  let values: SetupFlags;
  try {
    ({ values } = parseArgs({
      args,
      options: {
        board: { type: "string" },
        token: { type: "string" },
        ssh: { type: "string" },
        port: { type: "string" },
        "no-ssh": { type: "boolean" },
        "no-check": { type: "boolean" },
        "no-service": { type: "boolean" },
        yes: { type: "boolean" },
      },
    }));
  } catch (err) {
    throw new CliError(`${err instanceof Error ? err.message : err}\n${USAGE}`);
  }
  const paths = resolvePaths();
  const old = readRunnerConfig(paths);

  // --- what the owner asked for (a second setup keeps what the first one saved) ---
  const serverPort = values.port === undefined ? null : Number(values.port);
  if (serverPort !== null && !(Number.isInteger(serverPort) && serverPort > 0 && serverPort < 65536)) {
    throw new CliError(`--port ต้องเป็นเลขพอร์ตของบอร์ดที่เครื่อง server (ได้ "${values.port}")`);
  }
  if (values.ssh !== undefined && !validTarget(values.ssh)) {
    throw new CliError(`--ssh ต้องเป็น user@host หรือชื่อ Host ใน ~/.ssh/config (ได้ "${values.ssh}")`);
  }
  const given = values.board ?? old?.board ?? (values.ssh ? `http://127.0.0.1:${serverPort ?? 4545}` : undefined);
  const token = values.token ?? old?.token;
  if (!given || !token) throw new CliError(USAGE);
  const board = boardOrigin(given);
  if (!board) throw new CliError(`--board ต้องเป็น URL ของบอร์ด เช่น http://127.0.0.1:4545 (ได้ "${given}")`);

  const config: RunnerConfig = { ...old, board, token };
  const oldSsh = old ? sshOf(old) : null;
  if (values["no-ssh"]) delete config.ssh;
  else if (values.ssh !== undefined || (serverPort !== null && oldSsh)) {
    const local = localPort(board);
    if (local === null) {
      throw new CliError(`ใช้ --ssh ได้เมื่อ --board เป็นพอร์ตของเครื่องนี้ เช่น http://127.0.0.1:4545 (ได้ ${board}) — tunnel เปิดพอร์ตนั้นไปหาบอร์ดที่เครื่อง server`);
    }
    config.ssh = { target: values.ssh ?? oldSsh!.target, port: serverPort ?? (values.ssh ? local : oldSsh!.port) } satisfies SshConfig;
  } else if (serverPort !== null) throw new CliError(`--port ใช้คู่กับ --ssh\n${USAGE}`);
  const ssh = sshOf(config);

  const withService = !values["no-service"] && !process.env.DEVBOARD_RUNNER_NO_SERVICE;
  let service: ServiceManager = "none";
  if (withService) {
    service = (process.env.DEVBOARD_SERVICE as ServiceManager | undefined) || detectManager(paths);
    if (!["launchd", "systemd", "none"].includes(service)) throw new CliError(`DEVBOARD_SERVICE ไม่รู้จัก: ${service}`);
  }

  // --- a board installed here: the machine becomes a runner only when the owner says so ---
  const localBoard = withService ? installedBoard(paths) : null;
  if (localBoard) {
    const notice = [
      `เครื่องนี้มีบอร์ดติดตั้งอยู่ (พอร์ต ${localBoard.port}) — ถ้าเปลี่ยนเป็นตัวรัน บอร์ดในเครื่องนี้จะหยุดและ service ของบอร์ดจะถูกถอน`,
      `ฐานข้อมูลเดิมไม่ถูกลบ: ${paths.dbPath}`,
    ].join("\n");
    if (!values.yes) {
      const answer = process.stdin.isTTY ? (prompt(`${notice}\nเปลี่ยนเครื่องนี้เป็นตัวรันไหม? [y/N]`) ?? "") : "";
      if (!/^y(es)?$/i.test(answer.trim())) {
        throw new CliError(`${notice}\nยังไม่ได้เปลี่ยนอะไร — ถ้าตั้งใจ รันคำสั่งเดิมอีกครั้งพร้อม --yes`);
      }
    } else console.log(notice);
  }

  // --- pause what holds the tunnel's port, ask the board, and put things back if it says no ---
  const oldRunner = withService && old && liveRunner(paths) ? old : null;
  if (oldRunner) await stopRunner(paths, oldRunner);
  const boardWasRunning = localBoard !== null && (await ourHealth(paths, localBoard.port)) !== null;
  if (localBoard && boardWasRunning) await stopBoard(paths, localBoard);

  let name: string | null = null;
  if (!values["no-check"]) {
    // Asking who we are does not make the machine look connected; only the running runner does.
    const reply = await check(config, ssh);
    if (!reply.ok) {
      if (oldRunner) await startRunner(paths, oldRunner);
      let back = "";
      if (localBoard && boardWasRunning) {
        startBoard(paths, localBoard);
        const up = await waitFor(() => ourHealth(paths, localBoard.port));
        back = up ? " บอร์ดในเครื่องนี้เปิดกลับแล้ว" : ` แต่บอร์ดในเครื่องนี้ยังไม่ขึ้นกลับ — devboard start (log: ${paths.logFile})`;
      }
      const hint = reply.reason === "unreachable" ? " (หรือใช้ --no-check เพื่อบันทึกโดยยังไม่ตรวจ)" : "";
      throw new CliError(`${explain(reply, board)}${hint} — ยังไม่ได้บันทึกอะไร${back}`);
    }
    name = reply.data.machine.name;
  }

  const lines: string[] = [];
  if (localBoard) {
    unregister(paths, localBoard.service);
    renameSync(paths.configFile, boardConfigBackup(paths));
    lines.push(`หยุดบอร์ดในเครื่องนี้และถอน service ของบอร์ดแล้ว — ฐานข้อมูลเดิมยังอยู่ที่ ${paths.dbPath}`);
  }

  if (withService) {
    config.service = service;
    // Only the installed binary is ours to replace (`update`) or remove (`uninstall`); from source this is Bun itself.
    if (compiled()) config.bin = process.execPath;
    else delete config.bin;
  }
  writeRunnerConfig(paths, config);
  lines.push(
    name ? `ตั้งค่าตัวรันของเครื่อง ${name} แล้ว — บอร์ด ${board}` : `บันทึกการตั้งค่าตัวรันแล้ว (ยังไม่ได้ตรวจกับบอร์ด) — บอร์ด ${board}`,
    `  config: ${paths.runnerConfigFile}`,
  );
  if (ssh) lines.push(`  SSH tunnel: ${ssh.target} (${forwardSpec(board, ssh)}) — ตัวรันเปิดและต่อใหม่เอง`);

  if (!withService) {
    lines.push("  รัน `devboard runner` ค้างไว้เพื่อให้เครื่องนี้ต่ออยู่กับบอร์ด");
    console.log(lines.join("\n"));
    return;
  }

  const unit = runnerUnit(paths);
  mkdirSync(dirname(unit.logFile), { recursive: true });
  writeUnitFile(paths, unit, runnerCommand(paths, config));
  register(service, unit);
  if (!(await startRunner(paths, config))) throw new CliError(`ตั้งค่าแล้วแต่ตัวรันไม่ขึ้น — ดู log: ${unit.logFile}`);
  lines.push(
    `  service: ${service === "none" ? "background process (ไม่มี service manager)" : `${service} — เปิดเครื่องแล้วตัวรันขึ้นเอง`}`,
    `  หน้าบอร์ด: ${board}  (devboard open · devboard status)`,
  );
  console.log(lines.join("\n"));
}

/** Where the board's `config.json` goes when its machine becomes a runner (kept, so nothing is lost). */
export const boardConfigBackup = (paths: Paths) => `${paths.configFile}.board`;

// --- run -----------------------------------------------------------------------------

function ms(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const log = (text: string) => console.log(`${new Date().toISOString()} ${text}`);

/**
 * Stay up: keep this machine "ต่ออยู่" on the board and take the runs it hands
 * over. Asking for the next job is a long-poll the board holds, so it doubles
 * as the heartbeat. Nothing the board answers makes the runner exit.
 */
async function run() {
  const paths = resolvePaths();
  const config = readRunnerConfig(paths);
  if (!config) {
    throw new CliError(
      `ยังไม่ได้ตั้งค่าตัวรันของเครื่องนี้ (ไม่พบ ${paths.runnerConfigFile}) — รัน devboard runner setup --board <url> --token <token> ก่อน`,
    );
  }
  const other = liveRunner(paths);
  if (other) throw new CliError(`ตัวรันของเครื่องนี้รันอยู่แล้ว (pid ${other.pid}) — devboard stop ก่อนถ้าจะรันเอง`);
  const retryMs = ms("DEVBOARD_RUNNER_RETRY_MS", RETRY_MS);
  const graceMs = ms("DEVBOARD_RUNNER_GRACE_MS", START_GRACE_MS);
  const pollMs = ms("DEVBOARD_RUNNER_POLL_MS", WATCH_POLL_MS);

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

  const ssh = sshOf(config);
  // A tunnel left by a runner that was killed still holds the port: it is ours (same forward), so close it.
  const stale = readRunnerState(paths)?.tunnel?.pid;
  if (ssh && stale && /\bssh\b/.test(commandOf(stale) ?? "") && commandOf(stale)!.includes(forwardSpec(config.board, ssh))) {
    process.kill(stale, "SIGTERM");
  }
  const state: RunnerState = {
    pid: process.pid,
    version: VERSION,
    startedAt: new Date().toISOString(),
    connected: false,
    problem: null,
    tunnel: ssh ? { pid: null, problem: null } : null,
  };
  const save = () => writeRunnerState(paths, state);
  save();

  /**
   * Something that keeps failing (the tunnel, the board): say why once, not on
   * every try, and wait longer each time — up to 6x `retryMs` (30 s by default).
   */
  function retrying() {
    let said = "";
    let failures = 0;
    return {
      /** Log `line` unless it is what was said last. */
      say(line: string) {
        if (said !== line) log((said = line));
      },
      /** It failed again: wait before the next try (cut short when the runner stops). */
      wait: () => sleep(retryMs * Math.min(6, 2 ** failures++)),
      /** It works again: the next failure starts from the short wait. */
      recovered() {
        failures = 0;
      },
    };
  }

  /** Keep `ssh -N -L` open for as long as the runner lives; when it drops, open it again. */
  const tunnelling = ssh ? keepTunnel(ssh) : Promise.resolve();
  async function keepTunnel(ssh: SshConfig) {
    const link = retrying();
    while (!stopping.signal.aborted) {
      const tunnel = openTunnel(config!.board, ssh);
      let why = "ไม่พบคำสั่ง ssh ในเครื่องนี้";
      if (tunnel) {
        state.tunnel = { pid: tunnel.pid, problem: null };
        save();
        const opened = Date.now();
        const close = () => tunnel.close();
        stopping.signal.addEventListener("abort", close);
        why = await tunnel.ended;
        stopping.signal.removeEventListener("abort", close);
        if (stopping.signal.aborted) break;
        if (Date.now() - opened > 30_000) link.recovered();
      }
      state.tunnel = { pid: null, problem: why };
      save();
      link.say(`SSH tunnel ไป ${ssh.target} ไม่อยู่ (${why}) — จะต่อใหม่เอง`);
      await link.wait();
    }
  }
  const jobs: JobContext = { paths, graceMs, retryMs, pollMs, stopping: stopping.signal, log };
  // Runs the runner before this one left unfinished: watch them again and report how they end.
  void resumeRuns(jobs, config);

  /** Worktrees of merged Tickets: one round at a time, on every (re)connect and every `cleanupMs`. */
  let cleaning: Promise<void> | null = null;
  const clean = () => {
    if (cleaning || stopping.signal.aborted) return;
    cleaning = cleanUp(paths, log)
      .catch((err) => log(`ลบ worktree ผิดพลาด: ${err instanceof Error ? err.message : String(err)}`))
      .finally(() => (cleaning = null));
  };
  const cleanTimer = setInterval(clean, ms("DEVBOARD_RUNNER_CLEANUP_MS", CLEANUP_MS));

  /** The connection to the board: a long outage is one line in the log, not thousands. */
  const connection = retrying();
  /** The board has this machine's list of repos (told again after every outage: a machine added again starts with none). */
  let announced = false;
  while (!stopping.signal.aborted) {
    let reply: RunnerReply<Poll> | Extract<RunnerReply<unknown>, { ok: false }>;
    if (!announced) {
      // Re-read: `runner repo add` may have run since. Does not count as being connected.
      const told = await announceRepos(readRunnerConfig(paths) ?? config, stopping.signal);
      if (stopping.signal.aborted) break;
      if (told.ok) {
        announced = true;
        clean();
        if (told.data.unknown.length) log(`บอร์ดไม่มีระบบ ${told.data.unknown.join(", ")} — ข้าม repo ของระบบนั้น`);
        // The board answered: say so now, the first poll may hang for a while.
        reply = { ok: true, status: told.status, data: { job: null, machine: told.data.machine } };
      } else reply = told;
    } else {
      reply = await callBoard<Poll>(config, "/api/runner/jobs/next", {
        signal: stopping.signal,
        timeoutMs: POLL_HOLD_MS + 20_000,
      });
      if (stopping.signal.aborted) break;
    }
    if (reply.ok) {
      connection.say(`ต่อบอร์ดแล้ว — เครื่อง ${reply.data.machine.name}`);
      if (!state.connected) {
        state.connected = true;
        state.problem = null;
        save();
      }
      connection.recovered();
      stopRuns(jobs, config, reply.data.stop);
      // Not awaited: the next poll goes out at once, so the machine stays connected while a run starts.
      if (reply.data.job) {
        void handleJob(jobs, reply.data.job).catch((err) =>
          log(`งานผิดพลาด: ${err instanceof Error ? err.message : String(err)}`),
        );
      }
    } else {
      announced = false;
      const problem = explain(reply, config.board);
      connection.say(`${problem} — จะลองใหม่เอง`);
      if (state.connected || state.problem !== problem) {
        state.connected = false;
        state.problem = problem;
        save();
      }
      await connection.wait();
    }
  }
  clearInterval(cleanTimer);
  await tunnelling;
  await cleaning;
  clearRunnerState(paths);
  log("ตัวรันหยุดแล้ว");
}
