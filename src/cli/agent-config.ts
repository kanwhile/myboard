import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CliError } from "./commands.ts";

/**
 * How `devboard connect` finds and writes the `devboard` MCP server in each
 * Agent's own configuration. Claude Code goes through its CLI; OpenCode,
 * Codex and Cursor are config files merged in place (the old file is backed
 * up first); OpenBot is configured by hand in its app.
 */

export const SERVER_NAME = "devboard";

/** The Agent's config cannot be read or written safely; nothing was changed. */
export class ConfigError extends CliError {}

export type ConnectableKind = "claude-code" | "opencode" | "codex" | "cursor" | "openbot";
export const CONNECTABLE: ConnectableKind[] = ["claude-code", "opencode", "codex", "cursor", "openbot"];

/** The current `devboard` entry: whether there is one, and the token and MCP URL found in it. */
export type Existing = { present: boolean; token: string | null; url: string | null };

const NONE: Existing = { present: false, token: null, url: null };

export type AgentTarget = {
  kind: ConnectableKind;
  label: string;
  /** Where the setting lives, for messages and `connect --list`. */
  where: string;
  /** Null when installed; otherwise what was looked for. */
  missing(): string | null;
  /** Read the current `devboard` entry. Throws ConfigError if the config cannot be read safely. */
  existing(): Existing;
  /** Write (or replace) the `devboard` entry. Returns the backup file, if one was made. */
  write(mcpUrl: string, token: string): string | null;
};

const TOKEN_RE = /dvb_[A-Za-z0-9_-]+/;
const URL_RE = /https?:\/\/[^\s"']+/;

export function which(cmd: string): string | null {
  return Bun.which(cmd, { PATH: process.env.PATH ?? "" });
}

export function targetFor(kind: ConnectableKind, home: string): AgentTarget {
  switch (kind) {
    case "claude-code":
      return claudeCode();
    case "opencode": {
      const dir = join(process.env.XDG_CONFIG_HOME || join(home, ".config"), "opencode");
      return jsonTarget(kind, "OpenCode", join(dir, "opencode.json"), dir, "opencode", ["mcp"], (url, token) => ({
        type: "remote",
        url,
        enabled: true,
        headers: { Authorization: `Bearer ${token}` },
      }));
    }
    case "cursor": {
      const dir = join(home, ".cursor");
      return jsonTarget(kind, "Cursor", join(dir, "mcp.json"), dir, "cursor", ["mcpServers"], (url, token) => ({
        url,
        headers: { Authorization: `Bearer ${token}` },
      }));
    }
    case "codex":
      return codex(process.env.CODEX_HOME || join(home, ".codex"));
    case "openbot":
      return {
        kind,
        label: "OpenBot",
        where: "OpenBot → Marketplace → Apps (ตั้งเอง)",
        missing: () =>
          which("openbot-cli") || existsSync("/Applications/OpenBot.app") ? null : "openbot-cli หรือ /Applications/OpenBot.app",
        existing: () => NONE,
        write: () => null,
      };
  }
}

// --- Claude Code: `claude mcp …` -------------------------------------------------

function claudeCode(): AgentTarget {
  const run = (args: string[]) => {
    const claude = which("claude");
    if (!claude) throw new ConfigError("ไม่พบคำสั่ง claude");
    const p = Bun.spawnSync([claude, "mcp", ...args], { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    return { ok: p.exitCode === 0, out: p.stdout.toString() + p.stderr.toString() };
  };
  return {
    kind: "claude-code",
    label: "Claude Code",
    where: "claude mcp (scope user)",
    missing: () => (which("claude") ? null : "คำสั่ง claude"),
    existing() {
      const got = run(["get", SERVER_NAME]);
      if (!got.ok) return NONE;
      return { present: true, token: got.out.match(TOKEN_RE)?.[0] ?? null, url: got.out.match(URL_RE)?.[0] ?? null };
    },
    write(url, token) {
      if (run(["get", SERVER_NAME]).ok && !run(["remove", SERVER_NAME, "--scope", "user"]).ok) {
        run(["remove", SERVER_NAME]);
      }
      const add = run([
        "add",
        "--transport",
        "http",
        "--scope",
        "user",
        SERVER_NAME,
        url,
        "--header",
        `Authorization: Bearer ${token}`,
      ]);
      if (!add.ok) throw new ConfigError(`claude mcp add ไม่สำเร็จ: ${add.out.trim()}`);
      return null;
    },
  };
}

// --- JSON config files (OpenCode, Cursor) --------------------------------------------

function jsonTarget(
  kind: ConnectableKind,
  label: string,
  file: string,
  dir: string,
  cmd: string,
  path: string[],
  entry: (url: string, token: string) => Record<string, unknown>,
): AgentTarget {
  const read = (): Record<string, any> => {
    if (!existsSync(file)) return {};
    try {
      const value = JSON.parse(readFileSync(file, "utf8"));
      if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error();
      return value;
    } catch {
      throw new ConfigError(`อ่าน ${file} ไม่ได้ (ไม่ใช่ JSON object) — แก้ไฟล์ก่อนแล้วรันใหม่ ไม่ได้แตะไฟล์`);
    }
  };
  const servers = (config: Record<string, any>, create: boolean): Record<string, any> | null => {
    let node = config;
    for (const key of path) {
      if (typeof node[key] !== "object" || node[key] === null || Array.isArray(node[key])) {
        if (!create) return null;
        node[key] = {};
      }
      node = node[key];
    }
    return node;
  };
  return {
    kind,
    label,
    where: file,
    missing: () => (which(cmd) || existsSync(dir) ? null : `คำสั่ง ${cmd} หรือ ${dir}`),
    existing() {
      const current = servers(read(), false)?.[SERVER_NAME];
      if (current === undefined) return NONE;
      const url = typeof current?.url === "string" ? current.url : null;
      return { present: true, token: JSON.stringify(current).match(TOKEN_RE)?.[0] ?? null, url };
    },
    write(url, token) {
      const config = read();
      servers(config, true)![SERVER_NAME] = entry(url, token);
      return replaceFile(file, JSON.stringify(config, null, 2) + "\n");
    },
  };
}

// --- Codex: ~/.codex/config.toml ------------------------------------------------------

const TABLE_HEADER = /^\s*\[\[?/;
const OUR_TABLE = /^\s*\[\s*mcp_servers\s*\.\s*("devboard"|'devboard'|devboard)\s*(\]|\.)/;

/** Split config.toml into everything except our table(s), and our table's text. */
function splitToml(text: string): { rest: string[]; ours: string[] } {
  const rest: string[] = [];
  const ours: string[] = [];
  let inOurs = false;
  for (const line of text.split("\n")) {
    if (TABLE_HEADER.test(line)) inOurs = OUR_TABLE.test(line);
    (inOurs ? ours : rest).push(line);
  }
  return { rest, ours };
}

const tomlString = (s: string) => JSON.stringify(s);

function codex(dir: string): AgentTarget {
  const file = join(dir, "config.toml");
  const read = () => (existsSync(file) ? readFileSync(file, "utf8") : "");
  return {
    kind: "codex",
    label: "Codex",
    where: file,
    missing: () => (which("codex") || existsSync(dir) ? null : `คำสั่ง codex หรือ ${dir}`),
    existing() {
      const { ours } = splitToml(read());
      if (!ours.length) return NONE;
      const text = ours.join("\n");
      return { present: true, token: text.match(TOKEN_RE)?.[0] ?? null, url: text.match(URL_RE)?.[0] ?? null };
    },
    write(url, token) {
      const body = splitToml(read()).rest.join("\n").replace(/\n+$/, "");
      const table = [
        `[mcp_servers.${SERVER_NAME}]`,
        `url = ${tomlString(url)}`,
        `http_headers = { Authorization = ${tomlString(`Bearer ${token}`)} }`,
      ].join("\n");
      return replaceFile(file, (body ? body + "\n\n" : "") + table + "\n");
    },
  };
}

// --- files -------------------------------------------------------------------------------

/** Back the old file up (if any), then swap in the new content atomically. */
function replaceFile(file: string, content: string): string | null {
  mkdirSync(dirname(file), { recursive: true });
  let backup: string | null = null;
  if (existsSync(file)) {
    backup = `${file}.devboard-backup-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    for (let n = 1; existsSync(backup); n++) backup = backup.replace(/(-\d+)?$/, `-${n}`);
    copyFileSync(file, backup);
  }
  const tmp = `${file}.devboard-tmp`;
  writeFileSync(tmp, content, { mode: 0o600 });
  renameSync(tmp, file);
  return backup;
}
