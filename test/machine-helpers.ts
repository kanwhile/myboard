import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { resolvePaths } from "../src/cli/paths.ts";
import { RUNNER_PROTOCOL, RUNNER_PROTOCOL_HEADER, RUNNER_VERSION_HEADER } from "../src/core/runner-protocol.ts";
import type { Machine } from "../src/core/machine-domain.ts";
import type { TestBoard } from "./helpers.ts";

/** Helpers for tests that add เครื่อง and run a real ตัวรันประจำเครื่อง as a process. */

const MAIN = resolve(import.meta.dir, "../src/main.ts");

/** Add a เครื่อง as the owner does; the token is shown only here. */
export async function addMachine(board: TestBoard, name = "macbook"): Promise<{ machine: Machine; token: string }> {
  const res = await board.post("/api/machines", { name });
  if (res.status !== 201) throw new Error(`add machine: HTTP ${res.status} ${await res.text()}`);
  return res.json();
}

export async function listMachines(board: TestBoard): Promise<Machine[]> {
  return (await (await board.get("/api/machines")).json()).machines;
}

/** Call a `/api/runner/*` route the way the runner does. */
export function runnerFetch(
  board: TestBoard,
  path: string,
  opts: { token?: string | null; protocol?: number | null; version?: string; method?: string; body?: unknown } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const protocol = opts.protocol === undefined ? RUNNER_PROTOCOL : opts.protocol;
  if (protocol !== null) headers[RUNNER_PROTOCOL_HEADER] = String(protocol);
  headers[RUNNER_VERSION_HEADER] = opts.version ?? "9.9.9-test";
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  return fetch(board.url + path, {
    method: opts.method ?? "POST",
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}

export type CliResult = { code: number; out: string; err: string };

/**
 * A throwaway HOME for one machine. Every `devboard` command run through it sees
 * only that HOME — never the real config folder, database or services.
 */
export type TestHome = {
  home: string;
  /** The folders `devboard` resolves under this HOME. */
  paths: ReturnType<typeof resolvePaths>;
  env: Record<string, string>;
  /** Run `devboard <args>` to completion. */
  devboard(args: string[], extraEnv?: Record<string, string>): Promise<CliResult>;
  /** Start `devboard <args>` and leave it running; killed by `cleanup()`. */
  spawn(args: string[], extraEnv?: Record<string, string>): RunningCli;
  /** Make this HOME look like the server machine whose installed board listens on `port`. */
  installBoard(port: number): void;
  cleanup(): Promise<void>;
};

export type RunningCli = {
  proc: ReturnType<typeof Bun.spawn>;
  /** Everything written to stdout + stderr so far. */
  output(): string;
  kill(): Promise<void>;
};

export function makeTestHome(): TestHome {
  const home = mkdtempSync(join(tmpdir(), "devboard-home-"));
  // Explicit env: nothing of the real user (XDG_*, DEVBOARD_*) leaks in.
  const env: Record<string, string> = {
    HOME: home,
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    TMPDIR: tmpdir(),
    DEVBOARD_SERVICE: "none",
    // `runner setup` only saves the config: no service file, nothing left running.
    // A test of the service itself passes `{ DEVBOARD_RUNNER_NO_SERVICE: "" }` (see test/runner-service.test.ts).
    DEVBOARD_RUNNER_NO_SERVICE: "1",
    DEVBOARD_NO_BROWSER: "1",
    // Running from source: keep Bun's transpiler cache out of the throwaway HOME.
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
  };
  const paths = resolvePaths(env);
  const running: RunningCli[] = [];

  function spawn(args: string[], extraEnv: Record<string, string> = {}): RunningCli {
    const proc = Bun.spawn([process.execPath, MAIN, ...args], {
      env: { ...env, ...extraEnv },
      cwd: home,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    let text = "";
    const drain = async (stream: ReadableStream<Uint8Array>) => {
      const decoder = new TextDecoder();
      for await (const chunk of stream) text += decoder.decode(chunk, { stream: true });
    };
    const drained = Promise.all([drain(proc.stdout), drain(proc.stderr)]).catch(() => {});
    const cli: RunningCli = {
      proc,
      output: () => text,
      async kill() {
        if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGTERM");
        await proc.exited;
        await drained;
      },
    };
    running.push(cli);
    return cli;
  }

  return {
    home,
    paths,
    env,
    async devboard(args, extraEnv = {}) {
      const proc = Bun.spawn([process.execPath, MAIN, ...args], {
        env: { ...env, ...extraEnv },
        cwd: home,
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
    },
    spawn,
    installBoard(port) {
      mkdirSync(dirname(paths.configFile), { recursive: true });
      writeFileSync(paths.configFile, JSON.stringify({ port, service: "none", bin: "/nonexistent/devboard" }));
    },
    async cleanup() {
      await Promise.all(running.map((r) => r.kill()));
      rmSync(home, { recursive: true, force: true });
    },
  };
}

/** Poll until `check` returns something truthy. */
export async function eventually<T>(check: () => Promise<T | null | undefined | false>, timeoutMs = 8000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error("timed out waiting");
    await Bun.sleep(50);
  }
}

/** A port nothing listens on right now. */
export function freePort(): number {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
  const port = server.port!;
  void server.stop(true);
  return port;
}

/**
 * A stand-in for `ssh` so no test ever opens a real connection: put `dir` first
 * on PATH. It records how it was called and really forwards the `-L` port on
 * loopback, so a board on another local port plays "the board on the server".
 * A target starting with `down@` fails like an unreachable host.
 */
export function fakeSsh(dir: string): { dir: string; calls(): { pid: number; args: string[] }[] } {
  mkdirSync(dir, { recursive: true });
  const log = join(dir, "ssh-calls.jsonl");
  const script = join(dir, "ssh-fake.mjs");
  writeFileSync(
    script,
    `import { appendFileSync } from "node:fs";
import net from "node:net";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify({ pid: process.pid, args }) + "\\n");
if (args.at(-1).startsWith("down@")) {
  console.error("ssh: connect to host " + args.at(-1) + " port 22: Connection refused");
  process.exit(255);
}
const [, local, remote] = args[args.indexOf("-L") + 1].match(/^127\\.0\\.0\\.1:(\\d+):127\\.0\\.0\\.1:(\\d+)$/);
const server = net.createServer((client) => {
  const upstream = net.connect(Number(remote), "127.0.0.1");
  client.pipe(upstream).pipe(client);
  client.on("error", () => upstream.destroy());
  upstream.on("error", () => client.destroy());
});
server.on("error", (err) => {
  console.error("bind [127.0.0.1]:" + local + ": " + err.message);
  process.exit(255);
});
server.listen(Number(local), "127.0.0.1");
process.on("SIGTERM", () => process.exit(0));
`,
  );
  // The fake must run where PATH has no bun (the smoke test's built binary).
  writeFileSync(join(dir, "ssh"), `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
  return {
    dir,
    calls: () =>
      existsSync(log)
        ? readFileSync(log, "utf8")
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line))
        : [],
  };
}
