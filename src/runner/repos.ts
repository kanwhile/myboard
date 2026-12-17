import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CliError } from "../cli/commands.ts";
import { resolvePaths } from "../cli/paths.ts";
import { slugOfRepo } from "../core/domain.ts";
import { searchPath } from "../core/launcher.ts";
import type { Machine, MachineProject } from "../core/machine-domain.ts";
import { callBoard, type RunnerReply } from "./client.ts";
import { readRunnerConfig, writeRunnerConfig, type RunnerConfig } from "./config.ts";

/**
 * `devboard runner repo add <code> <path> | list | remove <code>` — where the
 * repo of a ระบบ is on this machine (ADR-0007). The path stays in this
 * machine's `runner.json`; the board is told only the code and the
 * `owner/repo` of the repo's origin.
 */

const USAGE = "ใช้: devboard runner repo add <รหัสระบบ> <path> | list [--json] | remove <รหัสระบบ>";

/** `repos` of the runner config: code of the ระบบ → absolute path. Anything else in there is ignored. */
export function repoPaths(config: RunnerConfig | null): Record<string, string> {
  const repos = config?.repos;
  if (!repos || typeof repos !== "object" || Array.isArray(repos)) return {};
  return Object.fromEntries(Object.entries(repos).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== ""));
}

/** `owner/repo` of the repo's origin on github.com, or "". */
export async function originSlug(path: string): Promise<string> {
  try {
    const proc = Bun.spawn(["git", "-C", path, "remote", "get-url", "origin"], {
      env: { ...process.env, PATH: searchPath(), GIT_TERMINAL_PROMPT: "0" },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
    });
    const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    return code === 0 ? (slugOfRepo(out) ?? "") : "";
  } catch {
    return "";
  }
}

/**
 * Tell the board this machine's whole list (a machine added again under the
 * same name starts with none). Does not make the machine look connected.
 */
export async function announceRepos(
  config: RunnerConfig,
  signal?: AbortSignal,
): Promise<RunnerReply<{ repos: MachineProject[]; unknown: string[]; machine: Machine }>> {
  const repos = await Promise.all(
    Object.entries(repoPaths(config)).map(async ([code, path]) => ({ code, repo: await originSlug(path) })),
  );
  return callBoard(config, "/api/runner/repos", { method: "PUT", body: { repos }, signal });
}

function refusal(reply: Extract<RunnerReply<unknown>, { ok: false }>, board: string): string {
  if (reply.reason === "unreachable") return `ต่อบอร์ดไม่ได้ที่ ${board} — ตรวจว่า SSH tunnel มาที่เครื่องนี้เปิดอยู่`;
  if (reply.reason === "unauthorized") return "บอร์ดไม่รับ token ของเครื่องนี้ — รัน devboard runner setup ใหม่";
  return reply.message;
}

export async function repo(args: string[]) {
  const [sub, ...rest] = args;
  let parsed: { values: { json?: boolean }; positionals: string[] };
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: "boolean" } } });
  } catch (err) {
    throw new CliError(`${err instanceof Error ? err.message : err}\n${USAGE}`);
  }
  const [code, where] = parsed.positionals;
  const paths = resolvePaths();
  const config = readRunnerConfig(paths);
  if (!config) {
    throw new CliError(`ยังไม่ได้ตั้งค่าตัวรันของเครื่องนี้ — รัน devboard runner setup --board <url> --token <token> ก่อน`);
  }
  const repos = repoPaths(config);
  /** The key in the config for a code typed in any case. */
  const known = (c: string) => Object.keys(repos).find((k) => k.toLowerCase() === c.toLowerCase());

  switch (sub) {
    case "add": {
      if (!code || !where) throw new CliError(USAGE);
      const path = resolve(where.startsWith("~/") ? join(homedir(), where.slice(2)) : where);
      if (!existsSync(join(path, ".git"))) throw new CliError(`ไม่พบ git repo ที่ ${path}`);
      const slug = await originSlug(path);
      // The board gets the code and owner/repo — not the path.
      const reply = await callBoard<{ repo: MachineProject; machine: Machine }>(
        config,
        `/api/runner/repos/${encodeURIComponent(code)}`,
        { method: "PUT", body: { repo: slug } },
      );
      if (!reply.ok) throw new CliError(`${refusal(reply, config.board)} — ยังไม่ได้บันทึกอะไร`);
      const canonical = reply.data.repo.code;
      const old = known(canonical);
      if (old) delete repos[old];
      writeRunnerConfig(paths, { ...config, repos: { ...repos, [canonical]: path } });
      console.log(
        `เครื่อง ${reply.data.machine.name} รันระบบ ${canonical} ได้แล้ว — repo ${path}${slug ? ` (${slug})` : " (ไม่มี origin บน GitHub)"}`,
      );
      return;
    }
    case "list": {
      const rows = await Promise.all(
        Object.entries(repos).map(async ([c, path]) => ({ code: c, path, repo: await originSlug(path) })),
      );
      if (parsed.values.json) return console.log(JSON.stringify({ repos: rows }, null, 2));
      if (!rows.length) return console.log("เครื่องนี้ยังไม่ได้ตั้ง repo ของระบบใด — devboard runner repo add <รหัสระบบ> <path>");
      for (const r of rows) console.log(`${r.code}\t${r.path}${r.repo ? `\t${r.repo}` : ""}`);
      return;
    }
    case "remove": {
      if (!code) throw new CliError(USAGE);
      const key = known(code);
      if (!key) throw new CliError(`เครื่องนี้ไม่ได้ตั้ง repo ของระบบ ${code}`);
      delete repos[key];
      writeRunnerConfig(paths, { ...config, repos });
      const reply = await callBoard(config, `/api/runner/repos/${encodeURIComponent(key)}`, { method: "DELETE" });
      console.log(`เครื่องนี้ไม่รันระบบ ${key} แล้ว`);
      if (!reply.ok) console.error(`แต่ยังบอกบอร์ดไม่ได้ (${refusal(reply, config.board)}) — ตัวรันจะบอกเองเมื่อต่อบอร์ดได้`);
      return;
    }
    default:
      throw new CliError(USAGE);
  }
}
