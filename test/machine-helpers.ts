import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

/* ===== A machine that takes runs (remote-run, lost-contact, review-fixes tests) ===== */

export function git(cwd: string, ...args: string[]): string {
  const p = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd });
  if (p.exitCode !== 0) throw new Error(p.stderr.toString());
  return p.stdout.toString().trim();
}

/** A git repo with one commit on `main`, at `<dir>/<name>`. */
export function makeRepo(dir: string, name: string): string {
  const repo = join(dir, name);
  git(dir, "init", "-q", "-b", "main", repo);
  writeFileSync(join(repo, "a.txt"), "a");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "init");
  return repo;
}

/** What a fake opencode does: say `output`, exit with `exit`; `hold` = only once `<dir>/release` exists. */
export type Fake = { exit?: number; output?: string; hold?: boolean };

/** A fake opencode in its own folder (returned; put it first on PATH); calls are recorded under `<dir>/<name>-calls`. */
export function writeFake(dir: string, name: string, { exit = 0, output = "", hold = false }: Fake = {}): string {
  const binDir = join(dir, `${name}-bin`);
  const callDir = join(dir, `${name}-calls`);
  mkdirSync(binDir, { recursive: true });
  mkdirSync(callDir, { recursive: true });
  writeFileSync(join(dir, `${name}-output`), output);
  writeFileSync(
    join(binDir, "opencode"),
    `#!/bin/sh
printf '%s\\0' "$PWD" "$@" > "${callDir}/call-$$.tmp" && mv "${callDir}/call-$$.tmp" "${callDir}/call-$$"
${hold ? `while [ -d "${dir}" ] && [ ! -e "${dir}/release" ]; do sleep 0.05; done` : ""}
cat "${dir}/${name}-output"
exit ${exit}
`,
    { mode: 0o755 },
  );
  return binDir;
}

/** How the fake opencode `name` was called so far. */
export function fakeCalls(dir: string, name: string): { cwd: string; argv: string[] }[] {
  const callDir = join(dir, `${name}-calls`);
  return readdirSync(callDir)
    .filter((f) => /^call-\d+$/.test(f))
    .map((f) => {
      const [cwd, ...argv] = readFileSync(join(callDir, f), "utf8").split("\0").slice(0, -1);
      return { cwd: cwd!, argv };
    });
}

/** Let every held fake opencode under `dir` end. */
export const releaseFakes = (dir: string) => writeFileSync(join(dir, "release"), "");

export type TestMachine = {
  name: string;
  home: TestHome;
  repo: string;
  token: string;
  runner: RunningCli | null;
  start(): Promise<void>;
  /** The runner dies with no chance to tidy up, as in a crash or power cut. */
  crash(): Promise<void>;
  /** What the runner keeps about its runs (`runner-runs.json`), by Ticket. */
  records(): Record<string, any>;
  /** Replace what the runner keeps about its runs (only while no runner is up). */
  writeRecords(runs: Record<string, any>): void;
};

export type TestMachineOptions = {
  fake?: Fake;
  /** `false`: OpenCode on the machine is not connected to the board. */
  connect?: boolean;
  /** `false`: the machine has not said it holds a repo of POS. */
  declare?: boolean;
  /** `false`: set up only; call `start()` for the runner. */
  start?: boolean;
  graceMs?: number;
  /** How often the runner asks which merged Tickets' worktrees to remove (ticket 20); default: the runner's own. */
  cleanupMs?: number;
  /** Where this machine reaches the board, when not directly (a `faultyBoard` in between). */
  boardUrl?: string;
};

/**
 * Another machine: its own throwaway HOME, a repo of ระบบ POS under `dir`, a fake
 * opencode FIRST on PATH (the launcher also looks in the usual install folders, so
 * never spawn a runner that may launch without it), and a running `devboard runner`.
 */
export async function runMachine(board: TestBoard, dir: string, name: string, opts: TestMachineOptions = {}): Promise<TestMachine> {
  const home = makeTestHome();
  const repo = makeRepo(dir, `${name}-repo`);
  const bin = writeFake(dir, name, opts.fake ?? { hold: true });
  const { token } = await addMachine(board, name);
  const ok = async (args: string[]) => {
    const res = await home.devboard(args);
    if (res.code !== 0) throw new Error(`devboard ${args.join(" ")}: ${res.err || res.out}`);
  };
  await ok(["runner", "setup", "--board", opts.boardUrl ?? board.url, "--token", token]);
  if (opts.connect !== false) {
    mkdirSync(join(home.home, ".config/opencode"), { recursive: true });
    await ok(["connect", "opencode", "--yes"]);
  }
  if (opts.declare !== false) await ok(["runner", "repo", "add", "POS", repo]);
  const runsFile = join(home.paths.dataDir, "runner-runs.json");
  const m: TestMachine = {
    name,
    home,
    repo,
    token,
    runner: null,
    async start() {
      m.runner = home.spawn(["runner"], {
        PATH: `${bin}:${home.env.PATH}`,
        DEVBOARD_RUNNER_GRACE_MS: String(opts.graceMs ?? 250),
        DEVBOARD_RUNNER_RETRY_MS: "100",
        DEVBOARD_RUNNER_POLL_MS: "50",
        ...(opts.cleanupMs ? { DEVBOARD_RUNNER_CLEANUP_MS: String(opts.cleanupMs) } : {}),
      });
      await eventually(async () => (await listMachines(board)).find((x) => x.name === name)?.connected);
    },
    async crash() {
      m.runner!.proc.kill("SIGKILL");
      await m.runner!.proc.exited;
    },
    records: () => JSON.parse(readFileSync(runsFile, "utf8")).runs,
    writeRecords: (runs) => writeFileSync(runsFile, JSON.stringify({ version: 1, runs })),
  };
  if (opts.start !== false) await m.start();
  return m;
}

/** A machine played by the test itself over HTTP: registered, declared POS, and seen just now. */
export async function rawMachine(board: TestBoard, name: string) {
  const { token, machine: registered } = await addMachine(board, name);
  const send = (path: string, body?: unknown, method = "POST") => runnerFetch(board, path, { token, body, method });
  const declared = await send("/api/runner/repos", { repos: [{ code: "POS", repo: "" }] }, "PUT");
  if (declared.status !== 200) throw new Error(`declare repos: HTTP ${declared.status}`);
  const beat = () => send("/api/runner/heartbeat");
  if ((await beat()).status !== 200) throw new Error("heartbeat refused");
  const poll = async () => (await (await send("/api/runner/jobs/next")).json()).job;
  const report = (jobId: string, what: string, body: unknown) => send(`/api/runner/jobs/${jobId}/${what}`, body);
  return {
    id: registered.id,
    token,
    send,
    beat,
    poll,
    report,
    /** Take the job "รัน" hands over and say it started. */
    async take(started: Record<string, string>) {
      const job = await eventually(poll);
      const res = await report(job.id, "started", started);
      if (res.status !== 200) throw new Error(`started: HTTP ${res.status} ${await res.text()}`);
      return job as { id: string; ref: string };
    },
  };
}

/**
 * The board as a machine reaches it over a link that can fail: a local server
 * that passes every request on to `board`, except those a rule picks out.
 *   "503"        answered 503 here; the board never hears the request
 *   "lose-reply" the board hears and answers, but the machine gets a 502 instead
 * Give its `url` to `runMachine(..., { boardUrl })`.
 */
export function faultyBoard(board: TestBoard) {
  type Fault = "503" | "lose-reply";
  let rule: ((path: string) => Fault | null) | null = null;
  const hits: { path: string; fault: Fault | null; body: string }[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const fault = rule?.(url.pathname) ?? null;
      const body = req.method === "GET" || req.method === "HEAD" ? undefined : await req.arrayBuffer();
      hits.push({ path: url.pathname, fault, body: body ? new TextDecoder().decode(body) : "" });
      const broken = (status: number) => Response.json({ error: { kind: "internal", message: "link down" } }, { status });
      if (fault === "503") return broken(503);
      const headers = new Headers(req.headers);
      headers.delete("host");
      let res: Response;
      try {
        res = await fetch(board.url + url.pathname + url.search, {
          method: req.method,
          headers,
          body,
          signal: req.signal,
        });
      } catch {
        return broken(502);
      }
      if (fault === "lose-reply") return broken(502);
      return new Response(res.status === 204 ? null : await res.arrayBuffer(), { status: res.status, headers: { "content-type": res.headers.get("content-type") ?? "application/json" } });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    /** From now on, requests whose path matches fail this way. */
    fail(match: RegExp, fault: Fault) {
      rule = (path) => (match.test(path) ? fault : null);
    },
    heal() {
      rule = null;
    },
    /** Requests that matched the rule so far. */
    faults: () => hits.filter((h) => h.fault !== null),
    /** The bodies of every request whose path matches, as sent by the machine. */
    sent: (match: RegExp) => hits.filter((h) => match.test(h.path)).map((h) => h.body),
    stop: () => server.stop(true),
  };
}
