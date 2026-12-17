import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startTestBoard, type TestBoard } from "./helpers.ts";
import { callTool } from "./agent-helpers.ts";
import { addMachine, eventually, freePort, listMachines, makeTestHome, type TestHome } from "./machine-helpers.ts";

/**
 * `devboard connect` / `devboard token` on a machine whose board is elsewhere
 * (multi-machine-runs ticket 02, ADR-0007). The CLI runs as a real process in a
 * throwaway HOME; the board is a test board reached by URL.
 */

let board: TestBoard;
const homes: TestHome[] = [];

function home(): TestHome {
  const h = makeTestHome();
  homes.push(h);
  return h;
}

/** A HOME where OpenCode is installed (its config folder exists) but nothing is configured. */
function homeWithOpencode(): TestHome & { opencodeFile: string } {
  const h = home();
  mkdirSync(join(h.home, ".config/opencode"), { recursive: true });
  return { ...h, opencodeFile: join(h.home, ".config/opencode/opencode.json") };
}

const opencodeEntry = (file: string) => JSON.parse(readFileSync(file, "utf8")).mcp.devboard;
const bearer = (entry: any): string => entry.headers.Authorization.replace(/^Bearer /, "");

async function agents(): Promise<any[]> {
  return (await (await board.get("/api/agents")).json()).agents;
}

beforeEach(async () => {
  board = await startTestBoard();
});

afterEach(async () => {
  await Promise.all(homes.splice(0).map((h) => h.cleanup()));
  await board.stop();
});

test("`devboard token create --board <url>` works on a machine with no board of its own, and the token speaks MCP", async () => {
  const h = home();

  const made = await h.devboard(["token", "create", "--board", board.url, "--name", "ci", "--json"]);

  expect(made.err).toBe("");
  expect(made.code).toBe(0);
  const { agent, token } = JSON.parse(made.out);
  expect(agent.name).toBe("ci");
  const beat = await callTool(board, token, "heartbeat", {});
  expect(beat.isError).toBeFalsy();
  // Nothing of a board was created on this machine.
  expect(existsSync(h.paths.configFile)).toBe(false);
  expect(existsSync(h.paths.dbPath)).toBe(false);
});

test("`devboard connect opencode --board <url>` points OpenCode's MCP at that board with a working token", async () => {
  const h = homeWithOpencode();

  const done = await h.devboard(["connect", "opencode", "--board", board.url + "/"]);

  expect(done.err).toBe("");
  expect(done.code).toBe(0);
  const entry = opencodeEntry(h.opencodeFile);
  expect(entry.url).toBe(board.url + "/mcp");
  expect((await callTool(board, bearer(entry), "heartbeat", {})).isError).toBeFalsy();
  const [agent] = await agents();
  expect(agent.kind).toBe("opencode");
  expect(agent.host).not.toBe("");
  expect(existsSync(h.paths.configFile)).toBe(false);
});

test("without --board, a machine set up as a runner connects its Agent to the runner's board, under the machine's name", async () => {
  const h = homeWithOpencode();
  const { token } = await addMachine(board, "macbook");
  expect((await h.devboard(["runner", "setup", "--board", board.url, "--token", token])).code).toBe(0);

  const done = await h.devboard(["connect", "opencode"]);

  expect(done.err).toBe("");
  expect(done.code).toBe(0);
  expect(opencodeEntry(h.opencodeFile).url).toBe(board.url + "/mcp");
  const [agent] = await agents();
  expect(agent).toMatchObject({ kind: "opencode", host: "macbook", name: "opencode@macbook" });
  // Connecting an Agent is not the runner: the machine does not look connected.
  expect((await listMachines(board))[0]!.connected).toBe(false);

  const made = await h.devboard(["token", "create", "--json"]);
  expect(JSON.parse(made.out).agent.host).toBe("macbook");
});

test("a board that does not answer says to check the tunnel, and nothing is written", async () => {
  const h = homeWithOpencode();
  const dead = `http://127.0.0.1:${freePort()}`;

  const done = await h.devboard(["connect", "opencode", "--board", dead]);

  expect(done.code).toBe(1);
  expect(done.err).toContain(dead);
  expect(done.err).toContain("SSH tunnel");
  expect(existsSync(h.opencodeFile)).toBe(false);

  const made = await h.devboard(["token", "create", "--board", dead]);
  expect(made.code).toBe(1);
  expect(made.err).toContain("SSH tunnel");
});

test("--board must be a URL", async () => {
  const done = await homeWithOpencode().devboard(["connect", "opencode", "--board", "macmini"]);

  expect(done.code).toBe(1);
  expect(done.err).toContain("--board");
});

test("connecting again to the board elsewhere replaces the token and revokes the old Agent", async () => {
  const h = homeWithOpencode();
  await h.devboard(["connect", "opencode", "--board", board.url]);
  const old = bearer(opencodeEntry(h.opencodeFile));

  const again = await h.devboard(["connect", "opencode", "--board", board.url, "--yes"]);

  expect(again.code).toBe(0);
  const fresh = bearer(opencodeEntry(h.opencodeFile));
  expect(fresh).not.toBe(old);
  expect((await callTool(board, fresh, "heartbeat", {})).isError).toBeFalsy();
  const res = await fetch(board.url + "/api/agents/me", { headers: { authorization: `Bearer ${old}` } });
  expect(res.status).toBe(401);
});

test("`devboard token rotate --board` puts the new token in the connected Agent's config", async () => {
  const h = homeWithOpencode();
  await h.devboard(["connect", "opencode", "--board", board.url]);
  const [agent] = await agents();

  const rotated = await h.devboard(["token", "rotate", agent.id, "--board", board.url, "--json"]);

  expect(rotated.code).toBe(0);
  const entry = opencodeEntry(h.opencodeFile);
  expect(bearer(entry)).toBe(JSON.parse(rotated.out).token);
  expect(entry.url).toBe(board.url + "/mcp");
});

test("`devboard connect --list` on a machine without a board asks the board each Agent was connected to", async () => {
  const h = homeWithOpencode();
  await h.devboard(["connect", "opencode", "--board", board.url]);

  const listed = await h.devboard(["connect", "--list"]);

  expect(listed.code).toBe(0);
  expect(listed.out).toContain("opencode");
  expect(listed.out).toContain("offline"); // known to the board, no heartbeat yet
  expect(listed.out).toContain(board.url);
});

test("`devboard connect claude-code --board <url>` registers that board's MCP URL with Claude Code", async () => {
  const h = home();
  // A stand-in `claude` that keeps what `claude mcp add` was given; the real one is never run.
  const bin = join(h.home, "fake-bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "claude"),
    `#!/bin/sh
state="$HOME/claude-mcp.txt"
case "$2" in
  get) [ -f "$state" ] && cat "$state" || exit 1 ;;
  remove) rm -f "$state" ;;
  add) echo "$*" > "$state" ;;
esac
`,
  );
  chmodSync(join(bin, "claude"), 0o755);

  const done = await h.devboard(["connect", "claude-code", "--board", board.url], { PATH: `${bin}:${h.env.PATH}` });

  expect(done.err).toBe("");
  expect(done.code).toBe(0);
  const added = readFileSync(join(h.home, "claude-mcp.txt"), "utf8");
  expect(added).toContain(`devboard ${board.url}/mcp `);
  const token = added.match(/dvb_[A-Za-z0-9_-]+/)![0];
  expect((await callTool(board, token, "heartbeat", {})).isError).toBeFalsy();
});

test("with neither --board nor a runner config, the commands use the board installed on this machine as before", async () => {
  const h = homeWithOpencode();

  const none = await h.devboard(["connect", "opencode"]);
  expect(none.code).toBe(1);
  expect(none.err).toContain(h.paths.configFile);
  expect(existsSync(h.opencodeFile)).toBe(false);

  const port = freePort();
  h.installBoard(port);
  const stopped = await h.devboard(["connect", "opencode"]);
  expect(stopped.code).toBe(1);
  expect(stopped.err).toContain("devboard start");

  h.spawn(["serve"], { DEVBOARD_PORT: String(port) });
  const local = `http://127.0.0.1:${port}`;
  await eventually(() => fetch(local + "/api/health").then((r) => r.ok, () => false));

  const done = await h.devboard(["connect", "opencode"]);
  expect(done.err).toBe("");
  expect(done.code).toBe(0);
  const entry = opencodeEntry(h.opencodeFile);
  expect(entry.url).toBe(local + "/mcp");
  const me = await fetch(local + "/api/agents/me", { headers: { authorization: `Bearer ${bearer(entry)}` } });
  expect(me.status).toBe(200);
});

test("a machine can tell whether its OpenCode is connected to a given board", async () => {
  const h = homeWithOpencode();
  // Asked from a process of that machine (its HOME), as the runner will.
  const ask = async (url: string) => {
    const script = `import { connectedAgent } from ${JSON.stringify(join(import.meta.dir, "../src/cli/connect.ts"))};
      console.log(JSON.stringify(await connectedAgent("opencode", ${JSON.stringify(url)})));`;
    const proc = Bun.spawn([process.execPath, "-e", script], { env: h.env, cwd: h.home, stdout: "pipe", stderr: "pipe" });
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    expect(err).toBe("");
    return JSON.parse(out);
  };

  expect(await ask(board.url)).toBeNull();

  await h.devboard(["connect", "opencode", "--board", board.url]);
  const [agent] = await agents();
  expect((await ask(board.url)).id).toBe(agent.id);
  // Connected, but to a board at another address.
  expect(await ask("http://127.0.0.1:1")).toBeNull();

  await board.delete(`/api/agents/${agent.id}`);
  expect(await ask(board.url)).toBeNull();
});

test("the Agents page names the machine an Agent is on", async () => {
  const html = await (await board.get("/")).text();
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]!);
  const bundle = (
    await Promise.all(scripts.map(async (u) => (await board.get(new URL(u, board.url).pathname)).text()))
  ).join("\n");

  expect(bundle).toContain(" · เครื่อง ");
});
