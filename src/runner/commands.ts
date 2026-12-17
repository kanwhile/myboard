import { existsSync, renameSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { CliError, logs as boardLogs, openBrowser, stageUpdate } from "../cli/commands.ts";
import { resolvePaths, type Paths } from "../cli/paths.ts";
import { isAlive, isRegistered, runnerUnit, unregister } from "../cli/service.ts";
import type { Machine } from "../core/machine-domain.ts";
import { VERSION } from "../version.ts";
import { explain } from "./cli.ts";
import { callBoard } from "./client.ts";
import { writeRunnerConfig, type RunnerConfig } from "./config.ts";
import { repoPaths } from "./repos.ts";
import { recordsWithPendingRun } from "./runs.ts";
import { managerOf, runnerMachine, startRunner, stopRunner } from "./service.ts";
import { liveRunner } from "./state.ts";
import { forwardSpec, sshOf } from "./tunnel.ts";

/**
 * `start`, `stop`, `status`, `logs`, `open`, `update`, `uninstall` on a machine
 * that is a ตัวรันประจำเครื่อง (ADR-0007): they are about the runner service and
 * the board it reaches, never about a board on this machine.
 */

function runnerHere(paths: Paths): RunnerConfig {
  const config = runnerMachine(paths);
  if (!config) throw new CliError("เครื่องนี้ไม่ได้ตั้งเป็นตัวรัน — devboard runner setup ก่อน");
  return config;
}

/** ระบบ whose repo this machine declared (`devboard runner repo add`). */
export function declaredRepos(config: RunnerConfig): { code: string; path: string }[] {
  return Object.entries(repoPaths(config)).map(([code, path]) => ({ code, path }));
}

/** Runs this machine started and has not yet reported as ended, as `status` lists them. */
export function unreportedRuns(paths: Paths, config: RunnerConfig): { ref: string; startedAt: string }[] {
  return recordsWithPendingRun(paths, config.board).map((r) => ({ ref: r.ref, startedAt: r.pending!.startedAt }));
}

export async function start() {
  const paths = resolvePaths();
  const config = runnerHere(paths);
  if (liveRunner(paths)) {
    console.log(`ตัวรันรันอยู่แล้ว — บอร์ด ${config.board}`);
    return;
  }
  if (!(await startRunner(paths, config))) throw new CliError(`ตัวรันไม่ขึ้น — ดู log: ${paths.runnerLogFile}`);
  console.log(`ตัวรันรันแล้ว — บอร์ด ${config.board}`);
}

export async function stop() {
  const paths = resolvePaths();
  const config = runnerHere(paths);
  if (!liveRunner(paths)) {
    console.log("ตัวรันไม่ได้รันอยู่");
    return;
  }
  await stopRunner(paths, config);
  console.log("หยุดตัวรันแล้ว (SSH tunnel ที่ตัวรันเปิดปิดไปด้วย) — เครื่องนี้จะขึ้นว่าไม่ได้ต่อบนบอร์ด");
}

export async function status(args: string[]) {
  const paths = resolvePaths();
  const config = runnerHere(paths);
  const service = managerOf(config);
  const unit = runnerUnit(paths);
  const live = liveRunner(paths);
  const ssh = sshOf(config);
  // `me` does not count as a heartbeat: asking for status never makes the machine look connected.
  const reply = await callBoard<{ machine: Machine }>(config, "/api/runner/me", { method: "GET", timeoutMs: 3000 });
  const tunnelPid = live?.tunnel?.pid ?? null;
  const info = {
    mode: "runner" as const,
    version: VERSION,
    runnerVersion: live?.version ?? null,
    running: live !== null,
    pid: live?.pid ?? null,
    board: config.board,
    url: config.board,
    reachable: reply.ok,
    problem: reply.ok ? null : explain(reply, config.board),
    machine: reply.ok ? reply.data.machine.name : null,
    connected: reply.ok ? reply.data.machine.connected : null,
    tunnel: ssh
      ? {
          target: ssh.target,
          forward: forwardSpec(config.board, ssh),
          up: tunnelPid !== null && isAlive(tunnelPid),
          pid: tunnelPid,
          problem: live?.tunnel?.problem ?? null,
        }
      : null,
    repos: declaredRepos(config),
    runs: unreportedRuns(paths, config),
    configFile: paths.runnerConfigFile,
    logFile: unit.logFile,
    service,
    serviceFile: unit.file,
    serviceRegistered: isRegistered(service, unit),
    /** A board database left on this machine from before it became a runner. */
    oldBoardDb: existsSync(paths.dbPath) ? paths.dbPath : null,
  };
  if (args.includes("--json")) {
    console.log(JSON.stringify(info, null, 2));
    return;
  }
  const serviceLine =
    service === "none"
      ? "none (background process)"
      : `${service} (${info.serviceRegistered ? "ลงทะเบียนแล้ว" : "ยังไม่ลงทะเบียน"}) — ${unit.file}`;
  const tunnelLine = !info.tunnel
    ? "ไม่ได้ตั้ง (ตัวรันไม่ได้เปิด tunnel เอง — devboard runner setup --ssh <user@host>)"
    : `${info.tunnel.up ? "เปิดอยู่" : "ไม่อยู่"} → ${info.tunnel.target} (${info.tunnel.forward})${
        info.tunnel.problem ? ` — ${info.tunnel.problem}` : ""
      }`;
  const lines = [
    `devboard ${VERSION} — ตัวรันประจำเครื่อง${info.machine ? ` "${info.machine}"` : ""}`,
    `ตัวรัน:      ${live ? `กำลังรัน (pid ${live.pid}${live.version !== VERSION ? `, เวอร์ชัน ${live.version}` : ""})` : "หยุดอยู่ (devboard start)"}`,
    `บอร์ด:      ${config.board}`,
    `ต่อบอร์ด:   ${info.reachable ? `ได้${info.connected ? " — บอร์ดเห็นเครื่องนี้ต่ออยู่" : " — แต่บอร์ดยังไม่เห็นตัวรันของเครื่องนี้"}` : `ไม่ได้ — ${info.problem}`}`,
    `SSH tunnel: ${tunnelLine}`,
    `ระบบที่ประกาศ: ${info.repos.length ? "" : "ยังไม่มี (devboard runner repo add <code> <path>)"}`,
    ...info.repos.map((r) => `  ${r.code}  ${r.path}`),
    `การรันที่ค้าง: ${info.runs.length ? "" : "ไม่มี"}`,
    ...info.runs.map((r) => `  ${r.ref}  เริ่ม ${r.startedAt}`),
    `config:     ${info.configFile}`,
    `log:        ${info.logFile}`,
    `service:    ${serviceLine}`,
  ];
  if (info.oldBoardDb) lines.push(`ฐานข้อมูลของบอร์ดเดิมในเครื่องนี้ (ไม่ได้ใช้): ${info.oldBoardDb}`);
  console.log(lines.join("\n"));
}

/** The board's page, as this machine reaches it (through the tunnel). */
export function open() {
  const config = runnerHere(resolvePaths());
  console.log(config.board);
  openBrowser(config.board);
}

export function logs(args: string[]) {
  return boardLogs(args, resolvePaths().runnerLogFile);
}

/** New binary, then the runner again; there is no database on a runner machine to back up or migrate. */
export async function update(args: string[]) {
  const paths = resolvePaths();
  const config = runnerHere(paths);
  if (typeof config.bin !== "string") throw new CliError("ไม่รู้ว่า binary อยู่ที่ไหน — รัน install.sh --runner ใหม่");
  const next = await stageUpdate(args, config.bin);
  if (!next) return;

  console.log(`อัปเดต devboard ${VERSION} → ${next.latest}`);
  const wasRunning = liveRunner(paths) !== null;
  if (wasRunning) await stopRunner(paths, config);
  renameSync(next.staged, config.bin);
  if (!wasRunning) {
    console.log("อัปเดตเสร็จ (ตัวรันหยุดอยู่ — devboard start)");
    return;
  }
  if (!(await startRunner(paths, config, (state) => state.version === next.latest))) {
    throw new CliError(`อัปเดตแล้วแต่ตัวรันไม่ขึ้น — ดู log: ${paths.runnerLogFile}`);
  }
  console.log(`อัปเดตเสร็จ — ตัวรันกลับมาต่อบอร์ด ${config.board} (บอร์ดที่เครื่อง server ต้องเป็นเวอร์ชันที่คุยกันได้)`);
}

export async function uninstall(args: string[]) {
  const paths = resolvePaths();
  const config = runnerHere(paths);
  const unit = runnerUnit(paths);

  if (liveRunner(paths)) await stopRunner(paths, config);
  unregister(paths, managerOf(config), unit);
  if (typeof config.bin === "string") rmSync(config.bin, { force: true });
  // Without its service this is a saved config again; a later `runner setup` reuses the board URL and token.
  const { service: _service, bin: _bin, ...kept } = config;
  writeRunnerConfig(paths, kept as RunnerConfig);
  console.log(`ถอน service ของตัวรัน${typeof config.bin === "string" ? ` และ ${config.bin}` : ""} แล้ว`);

  const oldDb = existsSync(paths.dbPath) ? ` รวมฐานข้อมูลของบอร์ดเดิม ${paths.dbPath}` : "";
  const purge =
    args.includes("--purge") ||
    /^y(es)?$/i.test((prompt(`ลบการตั้งค่าและข้อมูลในเครื่องนี้ด้วยไหม (${paths.dataDir}${oldDb})? [y/N]`) ?? "").trim());
  if (purge) {
    for (const path of [paths.dataDir, dirname(paths.runnerConfigFile), dirname(unit.logFile)]) {
      rmSync(path, { recursive: true, force: true });
    }
    console.log("ลบแล้ว — ที่เครื่อง server ถอดเครื่องนี้ด้วย devboard machine remove <ชื่อ>");
  } else {
    console.log(`เก็บการตั้งค่าไว้ที่ ${paths.runnerConfigFile} — ติดตั้งใหม่ด้วย install.sh --runner จะใช้ค่าเดิม`);
  }
}
