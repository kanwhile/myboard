/**
 * Smoke test for `devboard connect` and `devboard token` (ticket 13). Installs a
 * real binary into a temporary HOME (random port, DEVBOARD_SERVICE=none) and
 * puts fake Agent CLIs (`claude`, `opencode`, `codex`, `openbot-cli`) on PATH.
 * Nothing outside the temporary HOME is read or written.
 *
 *   bun run smoke
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const work = mkdtempSync(join(tmpdir(), "devboard-connect-"));
const home = join(work, "home");
const dist = join(work, "dist");
const fakeBin = join(work, "fake-bin");
const bin = join(home, ".local/bin/devboard");
let url = "";

const opencodeFile = join(home, ".config/opencode/opencode.json");
const codexFile = join(home, ".codex/config.toml");
const cursorFile = join(home, ".cursor/mcp.json");
const claudeState = join(home, ".fake-claude.json");

function env(): Record<string, string> {
  return {
    HOME: home,
    PATH: `${fakeBin}:/usr/bin:/bin:/usr/sbin:/sbin`,
    DEVBOARD_SERVICE: "none",
    DEVBOARD_NO_BROWSER: "1",
    TMPDIR: tmpdir(),
  };
}

async function run(cmd: string[], stdin?: string) {
  const proc = Bun.spawn(cmd, {
    env: env(),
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

const devboard = (args: string[], stdin?: string) => run([bin, ...args], stdin);

/** A fake executable; `claude` keeps its MCP servers in a JSON file under HOME. */
function fake(name: string, body = 'echo "$0 $@"') {
  const file = join(fakeBin, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

const FAKE_CLAUDE = `
state="$HOME/.fake-claude.json"
[ -f "$state" ] || echo '{}' > "$state"
exec bun -e '
const [cmd, sub, ...rest] = process.argv.slice(1);
const file = process.env.HOME + "/.fake-claude.json";
const state = JSON.parse(require("fs").readFileSync(file, "utf8"));
const save = () => require("fs").writeFileSync(file, JSON.stringify(state, null, 2));
if (cmd !== "mcp") process.exit(2);
if (sub === "get") { if (!state[rest[0]]) { console.error("not found"); process.exit(1); } console.log(JSON.stringify(state[rest[0]])); process.exit(0); }
if (sub === "remove") { if (!state[rest[0]]) process.exit(1); delete state[rest[0]]; save(); process.exit(0); }
if (sub === "add") {
  const pos = []; const entry = { headers: [] };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--transport" || a === "-t") entry.transport = rest[++i];
    else if (a === "--scope" || a === "-s") entry.scope = rest[++i];
    else if (a === "--header" || a === "-H") entry.headers.push(rest[++i]);
    else pos.push(a);
  }
  entry.url = pos[1]; state[pos[0]] = entry; save(); process.exit(0);
}
process.exit(2);
' -- "$@"
`;

async function agents(): Promise<any[]> {
  return (await (await fetch(`${url}/api/agents`)).json()).agents;
}

/** Call an MCP tool with a token; returns the HTTP status and parsed body. */
async function mcp(token: string, name = "heartbeat", args: Record<string, unknown> = {}) {
  const res = await fetch(`${url}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  return { status: res.status, body: res.status === 200 ? await res.json() : null };
}

const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const backups = (file: string) =>
  readdirSync(resolve(file, "..")).filter((f) => f.startsWith(file.split("/").pop()! + ".devboard-backup-"));
const bearerIn = (text: string) => text.match(/dvb_[A-Za-z0-9_-]+/)![0];

beforeAll(async () => {
  const build = Bun.spawnSync([process.execPath, "run", join(root, "scripts/build.ts"), "--outdir", dist], {
    stdout: "pipe",
    stderr: "pipe",
  });
  if (build.exitCode !== 0) throw new Error(build.stderr.toString());
  mkdirSync(fakeBin, { recursive: true });
  // The fake claude runs on Bun; link the test's Bun into the fake PATH.
  fake("bun", `exec "${process.execPath}" "$@"`);
  fake("claude", FAKE_CLAUDE);
  fake("opencode");
  fake("codex");
  fake("openbot-cli", 'echo "openbot-cli 1.0 $@"');

  const res = await run(["sh", join(dist, "install.sh"), "--file", dist]);
  if (res.code !== 0) throw new Error(res.err);
  url = JSON.parse((await devboard(["status", "--json"])).out).url;
}, 120_000);

afterAll(async () => {
  if (existsSync(bin)) await devboard(["stop"]);
  rmSync(work, { recursive: true, force: true });
});

test("an Agent that is not installed is reported and no token is left behind", async () => {
  const before = (await agents()).length;

  const res = await devboard(["connect", "cursor"]);

  expect(res.code).not.toBe(0);
  expect(res.err).toContain("Cursor");
  expect(res.err).toContain("ไม่พบ");
  expect((await agents()).length).toBe(before);
});

test("connect claude-code adds an HTTP MCP server through Claude Code's CLI with a working token", async () => {
  const res = await devboard(["connect", "claude-code"]);

  expect(res.code).toBe(0);
  const entry = readJson(claudeState).devboard;
  expect(entry.transport).toBe("http");
  expect(entry.url).toBe(`${url}/mcp`);
  const token = bearerIn(entry.headers.join(" "));
  expect(entry.headers).toEqual([`Authorization: Bearer ${token}`]);

  const agent = (await agents()).find((a) => a.kind === "claude-code");
  // Named after the Agent kind and this machine.
  expect(agent.host).not.toBe("");
  expect(agent.name).toBe(`claude-code@${agent.host}`);
  expect(agent.status).toBe("offline");

  // The board sees the Agent come online at its first heartbeat.
  const beat = await mcp(token);
  expect(beat.status).toBe(200);
  expect(beat.body.result.isError).toBeFalsy();
  expect((await agents()).find((a) => a.id === agent.id).status).not.toBe("offline");
});

test("connect opencode merges into the existing config and backs the old file up", async () => {
  mkdirSync(resolve(opencodeFile, ".."), { recursive: true });
  const original = { $schema: "https://opencode.ai/config.json", theme: "dark", mcp: { other: { type: "local", command: ["x"] } } };
  writeFileSync(opencodeFile, JSON.stringify(original, null, 2));

  const res = await devboard(["connect", "opencode", "--scope", "write-confirm"]);

  expect(res.code).toBe(0);
  const config = readJson(opencodeFile);
  expect(config.theme).toBe("dark");
  expect(config.mcp.other).toEqual(original.mcp.other);
  expect(config.mcp.devboard.type).toBe("remote");
  expect(config.mcp.devboard.url).toBe(`${url}/mcp`);
  const token = bearerIn(config.mcp.devboard.headers.Authorization);
  expect((await mcp(token)).status).toBe(200);
  expect((await agents()).find((a) => a.kind === "opencode").scope).toBe("write-confirm");

  const saved = backups(opencodeFile);
  expect(saved.length).toBe(1);
  expect(readJson(join(resolve(opencodeFile, ".."), saved[0]!))).toEqual(original);
});

test("connect codex merges a TOML table and keeps the rest of config.toml", async () => {
  mkdirSync(resolve(codexFile, ".."), { recursive: true });
  const original = 'model = "o3"\n\n[mcp_servers.other]\ncommand = "x"\nargs = ["a"]\n';
  writeFileSync(codexFile, original);

  const res = await devboard(["connect", "codex"]);

  expect(res.code).toBe(0);
  const text = readFileSync(codexFile, "utf8");
  expect(text).toContain('model = "o3"');
  expect(text).toContain('[mcp_servers.other]\ncommand = "x"\nargs = ["a"]');
  expect(text).toContain("[mcp_servers.devboard]");
  expect(text).toContain(`url = "${url}/mcp"`);
  expect((await mcp(bearerIn(text))).status).toBe(200);
  expect(backups(codexFile).length).toBe(1);
});

test("connect cursor writes the global mcp.json once Cursor is installed", async () => {
  mkdirSync(resolve(cursorFile, ".."), { recursive: true });
  writeFileSync(cursorFile, JSON.stringify({ mcpServers: { other: { command: "x" } } }));

  const res = await devboard(["connect", "cursor", "--name", "Cursor บนโน้ตบุ๊ก"]);

  expect(res.code).toBe(0);
  const config = readJson(cursorFile);
  expect(config.mcpServers.other).toEqual({ command: "x" });
  expect(config.mcpServers.devboard.url).toBe(`${url}/mcp`);
  expect((await mcp(bearerIn(config.mcpServers.devboard.headers.Authorization))).status).toBe(200);
  expect((await agents()).find((a) => a.kind === "cursor").name).toBe("Cursor บนโน้ตบุ๊ก");
});

test("connecting again asks first; declining changes nothing", async () => {
  const before = readFileSync(opencodeFile, "utf8");
  const count = (await agents()).length;

  const res = await devboard(["connect", "opencode"], "n\n");

  expect(res.code).toBe(0);
  expect(res.out).toContain("ตั้งค่าไว้แล้ว");
  expect(readFileSync(opencodeFile, "utf8")).toBe(before);
  expect((await agents()).length).toBe(count);
});

test("replacing an existing connection revokes the old token and leaves one Agent", async () => {
  const oldToken = bearerIn(readJson(opencodeFile).mcp.devboard.headers.Authorization);

  const res = await devboard(["connect", "opencode"], "y\n");

  expect(res.code).toBe(0);
  const newToken = bearerIn(readJson(opencodeFile).mcp.devboard.headers.Authorization);
  expect(newToken).not.toBe(oldToken);
  expect((await mcp(oldToken)).status).toBe(401);
  expect((await mcp(newToken)).status).toBe(200);
  expect((await agents()).filter((a) => a.kind === "opencode").length).toBe(1);
  expect(readJson(opencodeFile).theme).toBe("dark");

  // --yes replaces without asking; running it twice still leaves a single connection.
  expect((await devboard(["connect", "opencode", "--yes"])).code).toBe(0);
  expect((await devboard(["connect", "opencode", "--yes"])).code).toBe(0);
  expect((await agents()).filter((a) => a.kind === "opencode").length).toBe(1);
  expect(Object.keys(readJson(opencodeFile).mcp).sort()).toEqual(["devboard", "other"]);
});

test("a devboard entry made by hand is found and its token revoked when replaced", async () => {
  const created = JSON.parse((await devboard(["token", "create", "--kind", "codex", "--json"])).out);
  const text = readFileSync(codexFile, "utf8").replace(/dvb_[A-Za-z0-9_-]+/, created.token);
  writeFileSync(codexFile, text);
  // Forget what `connect` remembered about codex, so only the config file tells.
  const remembered = join(JSON.parse((await devboard(["status", "--json"])).out).dataDir, "connections.json");
  const { codex: _, ...others } = readJson(remembered);
  writeFileSync(remembered, JSON.stringify(others));

  const res = await devboard(["connect", "codex", "--yes"]);

  expect(res.code).toBe(0);
  expect((await mcp(created.token)).status).toBe(401);
  expect(readFileSync(codexFile, "utf8").match(/\[mcp_servers\.devboard\]/g)!.length).toBe(1);
});

test("connect openbot prints what to paste, the planner instructions, and records openbot-cli as dispatch", async () => {
  const res = await devboard(["connect", "openbot"]);

  expect(res.code).toBe(0);
  expect(res.out).toContain("Marketplace → Apps → Add MCP server");
  expect(res.out).toContain("devboard");
  expect(res.out).toContain(`${url}/mcp`);
  expect(res.out).toContain("Authorization: Bearer dvb_");
  expect(res.out).toContain("ผู้วางแผน");
  expect(res.out).toContain("create_plan");
  expect((await mcp(bearerIn(res.out))).status).toBe(200);

  const agent = (await agents()).find((a) => a.kind === "openbot");
  expect(agent.role).toBe("planner");
  expect(agent.dispatch).toEqual([join(fakeBin, "openbot-cli"), "run", "devboard"]);
});

test("connect --list shows the Agents configured on this machine", async () => {
  const res = await devboard(["connect", "--list"]);

  expect(res.code).toBe(0);
  for (const part of ["claude-code", "opencode", "codex", "cursor", "openbot", opencodeFile, codexFile]) {
    expect(res.out).toContain(part);
  }
  expect(res.out).not.toContain("dvb_");
});

test("token create, rotate and revoke work from the CLI", async () => {
  const created = JSON.parse(
    (await devboard(["token", "create", "--kind", "custom", "--name", "script", "--scope", "read", "--json"])).out,
  );
  expect(created.agent.scope).toBe("read");
  expect((await mcp(created.token)).status).toBe(200);

  const rotated = JSON.parse((await devboard(["token", "rotate", created.agent.id, "--json"])).out);
  expect(rotated.token).not.toBe(created.token);
  expect((await mcp(created.token)).status).toBe(401);
  expect((await mcp(rotated.token)).status).toBe(200);

  expect((await devboard(["token", "revoke", created.agent.id])).code).toBe(0);
  expect((await mcp(rotated.token)).status).toBe(401);
});

test("rotating the token of a connected Agent rewrites its config", async () => {
  const agent = (await agents()).find((a) => a.kind === "cursor");
  const before = bearerIn(readJson(cursorFile).mcpServers.devboard.headers.Authorization);

  const res = await devboard(["token", "rotate", agent.id]);

  expect(res.code).toBe(0);
  const after = bearerIn(readJson(cursorFile).mcpServers.devboard.headers.Authorization);
  expect(after).not.toBe(before);
  expect((await mcp(after)).status).toBe(200);
});

test("a config file that is not valid JSON is left alone and no token is left behind", async () => {
  writeFileSync(cursorFile, "{ not json");
  const count = (await agents()).length;

  const res = await devboard(["connect", "cursor", "--yes"]);

  expect(res.code).not.toBe(0);
  expect(res.err).toContain("JSON");
  expect(res.err).not.toContain("    at ");
  expect(readFileSync(cursorFile, "utf8")).toBe("{ not json");
  expect((await agents()).length).toBe(count);
});
