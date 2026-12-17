import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { parseArgs as nodeParseArgs, type ParseArgsConfig } from "node:util";
import { AGENT_KINDS, AGENT_ROLES, AGENT_SCOPES, type Agent, type AgentKind } from "../core/agent-domain.ts";
import { agentInstructions } from "../core/agent-instructions.ts";
import { CONNECTABLE, ConfigError, SERVER_NAME, targetFor, which, type ConnectableKind } from "./agent-config.ts";
import { resolveBoard, unreachable, type BoardTarget } from "./board-target.ts";
import { CliError } from "./commands.ts";
import { resolvePaths, type Paths } from "./paths.ts";

/**
 * `devboard connect <agent>` and `devboard token …` (ticket 13). Tokens are
 * created through the running board's REST API; this file only orchestrates.
 * Which board that is — this machine's own or one elsewhere — is decided by
 * `resolveBoard` (`--board`, ADR-0007).
 */

export class ConnectError extends CliError {}

/** Unknown or malformed options are a usage error, not a crash. */
function parseArgs<const T extends ParseArgsConfig>(config: T): ReturnType<typeof nodeParseArgs<T>> {
  try {
    return nodeParseArgs(config);
  } catch (err) {
    throw new ConnectError(err instanceof Error ? err.message : String(err));
  }
}

/** What `connect` remembers per Agent kind on this machine (`connections.json`). */
type Connection = {
  kind: ConnectableKind;
  agentId: string;
  name: string;
  where: string;
  connectedAt: string;
  /** Origin of the board the Agent was connected to; absent in records written before `--board` existed. */
  board?: string;
};
type Connections = Partial<Record<ConnectableKind, Connection>>;

/** This machine's own name: macOS's LocalHostName (hostname() can be a DHCP address), else the hostname. */
function localName(): string {
  if (process.platform === "darwin") {
    const name = Bun.spawnSync(["scutil", "--get", "LocalHostName"], { stdout: "pipe", stderr: "ignore" });
    const value = name.stdout.toString().trim();
    if (name.exitCode === 0 && value) return value;
  }
  return hostname().replace(/\.local$/, "");
}
const connectionsFile = (paths: Paths) => join(paths.dataDir, "connections.json");

function readConnections(paths: Paths): Connections {
  try {
    return JSON.parse(readFileSync(connectionsFile(paths), "utf8"));
  } catch {
    return {};
  }
}

function writeConnections(paths: Paths, value: Connections) {
  mkdirSync(paths.dataDir, { recursive: true });
  writeFileSync(connectionsFile(paths), JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
}

// --- the running board's API ----------------------------------------------------------

type Board = Pick<BoardTarget, "base"> & { elsewhere?: boolean };

/** The name the board should show for the machine this Agent lives on. */
const machineOf = (b: BoardTarget) => b.machine ?? localName();

async function api<T>(b: Board, method: string, path: string, body?: unknown, token?: string): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(b.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ConnectError(b.elsewhere === false ? "บอร์ดไม่ได้รันอยู่ — รัน `devboard start` ก่อน" : unreachable(b.base));
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) throw new ApiError(res.status, data?.error?.message ?? `HTTP ${res.status}`);
  return data as T;
}

class ApiError extends ConnectError {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type Created = { agent: Agent; token: string };

/** Revoke an Agent; one that is already gone is fine. */
async function revokeQuietly(b: Board, id: string) {
  try {
    await api(b, "DELETE", `/api/agents/${encodeURIComponent(id)}`);
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 404)) throw err;
  }
}

async function agentIdOfToken(b: Board, token: string): Promise<string | null> {
  try {
    return (await api<{ agent: Agent }>(b, "GET", "/api/agents/me", undefined, token)).agent.id;
  } catch (err) {
    if (err instanceof ApiError) return null; // not a token of this board
    throw err;
  }
}

/**
 * The Agent of `kind` on this machine, if its own config points its MCP at the
 * board at `board` (an origin) with a token that board still accepts; else null.
 * This is what "OpenCode บนเครื่องนี้เชื่อมกับบอร์ดนี้แล้ว" means for the ตัวรันประจำเครื่อง
 * (ADR-0007): it reads what the Agent will really use, not `connections.json`.
 */
export async function connectedAgent(kind: ConnectableKind, board: string, paths = resolvePaths()): Promise<Agent | null> {
  let existing;
  try {
    existing = targetFor(kind, paths.home).existing();
  } catch {
    return null; // config unreadable
  }
  if (!existing.token || existing.url !== `${board}/mcp`) return null;
  try {
    return (await api<{ agent: Agent }>({ base: board }, "GET", "/api/agents/me", undefined, existing.token)).agent;
  } catch {
    return null;
  }
}

function confirm(question: string): boolean {
  return /^y(es)?$/i.test((prompt(`${question} [y/N]`) ?? "").trim());
}

function option<T extends string>(value: string | undefined, allowed: readonly T[], name: string): T | undefined {
  if (value === undefined) return undefined;
  if (!allowed.includes(value as T)) throw new ConnectError(`--${name} ต้องเป็นหนึ่งใน: ${allowed.join(", ")}`);
  return value as T;
}

// --- connect -----------------------------------------------------------------------------

export async function connect(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      list: { type: "boolean" },
      yes: { type: "boolean", short: "y" },
      name: { type: "string" },
      scope: { type: "string" },
      role: { type: "string" },
      "openbot-agent": { type: "string" },
      board: { type: "string" },
    },
  });
  if (values.list) return listConnections(values.board);

  const kind = positionals[0] as ConnectableKind | "custom" | undefined;
  if (!kind || kind === "custom" || !CONNECTABLE.includes(kind)) {
    throw new ConnectError(
      `ระบุ Agent: devboard connect <${CONNECTABLE.join("|")}>` +
        (kind === "custom" ? " — Agent แบบ custom ใช้ `devboard token create` แทน" : ""),
    );
  }
  const scope = option(values.scope, AGENT_SCOPES, "scope");
  const role = option(values.role, AGENT_ROLES, "role");

  const paths = resolvePaths();
  const target = targetFor(kind, paths.home);
  const missing = target.missing();
  if (missing) {
    throw new ConnectError(`ไม่พบ ${target.label} ในเครื่องนี้ (มองหา ${missing}) — ติดตั้ง ${target.label} ก่อนแล้วรันใหม่; ไม่ได้สร้าง token`);
  }

  const b = await resolveBoard(values.board);
  const existing = target.existing();
  const connections = readConnections(paths);
  const record = connections[kind];
  if (existing.present || record) {
    const where = existing.present ? target.where : `บันทึกของเครื่องนี้ (${record!.name})`;
    if (!values.yes && !confirm(`${target.label} ตั้งค่า ${SERVER_NAME} ไว้แล้วใน ${where} — แทนที่และ revoke token เก่าไหม?`)) {
      console.log(`${target.label} ตั้งค่าไว้แล้ว — ไม่ได้เปลี่ยนอะไร (ใช้ --yes เพื่อแทนที่)`);
      return;
    }
  }

  // Resolve the old Agent(s) before anything changes.
  const oldIds = new Set<string>();
  if (record && (!record.board || record.board === b.base)) oldIds.add(record.agentId);
  if (existing.token) {
    const id = await agentIdOfToken(b, existing.token);
    if (id) oldIds.add(id);
  }

  const dispatch = kind === "openbot" ? openbotDispatch(values["openbot-agent"] ?? SERVER_NAME) : null;
  const created = await api<Created>(b, "POST", "/api/agents", {
    kind,
    name: values.name ?? `${kind}@${machineOf(b)}`,
    host: machineOf(b),
    role,
    scope,
    dispatch: dispatch ?? undefined,
  });

  let backup: string | null;
  try {
    backup = target.write(b.mcpUrl, created.token);
  } catch (err) {
    await revokeQuietly(b, created.agent.id);
    if (err instanceof ConfigError) throw new ConnectError(`${err.message} (ยกเลิก token ที่เพิ่งสร้างแล้ว)`);
    throw err;
  }

  for (const id of oldIds) if (id !== created.agent.id) await revokeQuietly(b, id);
  connections[kind] = {
    kind,
    agentId: created.agent.id,
    name: created.agent.name,
    where: target.where,
    connectedAt: new Date().toISOString(),
    board: b.base,
  };
  writeConnections(paths, connections);

  if (kind === "openbot") printOpenbot(b, created, dispatch);
  else {
    console.log(`✓ เชื่อม ${target.label} แล้ว — ${created.agent.name} (${created.agent.id}, สิทธิ์ ${created.agent.scope})`);
    console.log(`  ตั้งค่า MCP server "${SERVER_NAME}" ใน ${target.where} → ${b.mcpUrl}`);
    if (backup) console.log(`  สำรองไฟล์เดิมไว้ที่ ${backup}`);
  }
  if (oldIds.size) console.log(`  revoke token เก่าแล้ว (${[...oldIds].join(", ")})`);
  console.log(`  Agent จะขึ้นในหน้า Agents (${b.base}/#/agents) เมื่อเรียก heartbeat ครั้งแรก — เปิด ${target.label} ใหม่ถ้ากำลังรันอยู่`);
}

/** `openbot-cli run <agent> …` when the CLI is installed and answers; else null (OpenBot polls). */
function openbotDispatch(agent: string): string[] | null {
  const cli = which("openbot-cli");
  if (!cli) return null;
  const probe = Bun.spawnSync([cli, "--help"], { stdout: "ignore", stderr: "ignore", stdin: "ignore" });
  return probe.exitCode === 0 ? [cli, "run", agent] : null;
}

function printOpenbot(b: BoardTarget, created: Created, dispatch: string[] | null) {
  console.log(
    [
      `✓ สร้าง token ให้ ${created.agent.name} (${created.agent.id}, บทบาท ${created.agent.role}) แล้ว`,
      "",
      "วางค่านี้ใน OpenBot: Marketplace → Apps → Add MCP server  (token แสดงครั้งนี้ครั้งเดียว)",
      `  Name:    ${SERVER_NAME}`,
      `  URL:     ${b.mcpUrl}`,
      `  Header:  Authorization: Bearer ${created.token}`,
      "",
      "Instructions สำหรับ OpenBot (บทบาทผู้วางแผน):",
      agentInstructions(created.agent.role)
        .split("\n")
        .map((l) => `  ${l}`)
        .join("\n"),
      "",
      dispatch
        ? `ช่องทางปลุก: ${dispatch.join(" ")} <ข้อความ> --id <key> (บันทึกให้ Agent แล้ว)`
        : "ไม่พบ openbot-cli ที่ใช้ได้ — บอร์ดปลุก OpenBot ไม่ได้ OpenBot ต้องเรียก get_request / poll เอง",
    ].join("\n"),
  );
}

async function listConnections(boardFlag: string | undefined) {
  const paths = resolvePaths();
  const connections = Object.values(readConnections(paths));
  if (!connections.length) {
    console.log("ยังไม่ได้เชื่อม Agent ใดบนเครื่องนี้ — devboard connect <agent>");
    return;
  }
  const b = await resolveBoard(boardFlag).catch(() => null);
  const lines = await Promise.all(
    connections.map(async (c) => {
      // Ask the board the Agent was connected to; an older record means the board this command resolves to.
      const base = c.board ?? b?.base;
      let state = "บอร์ดไม่ได้รัน";
      if (base) {
        try {
          state = (await api<{ agent: Agent }>({ base }, "GET", `/api/agents/${encodeURIComponent(c.agentId)}`)).agent.status;
        } catch (err) {
          state = err instanceof ApiError ? "ถูก revoke แล้ว" : "ต่อบอร์ดไม่ได้";
        }
      }
      return `${c.kind.padEnd(12)} ${c.name}  ${c.agentId}  ${state}\n${" ".repeat(13)}${c.where}${c.board ? `  (บอร์ด ${c.board})` : ""}`;
    }),
  );
  console.log(lines.join("\n"));
}

// --- token create / rotate / revoke ----------------------------------------------------------

export async function token(args: string[]) {
  const [sub, ...rest] = args;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      kind: { type: "string" },
      name: { type: "string" },
      scope: { type: "string" },
      role: { type: "string" },
      json: { type: "boolean" },
      board: { type: "string" },
    },
  });
  if (!sub || !["create", "rotate", "revoke"].includes(sub)) throw new ConnectError(TOKEN_USAGE);
  const b = await resolveBoard(values.board);
  const print = (created: Created, verb: string) => {
    if (values.json) console.log(JSON.stringify(created, null, 2));
    else {
      console.log(`${verb} token ให้ ${created.agent.name} (${created.agent.id}, สิทธิ์ ${created.agent.scope}) — แสดงครั้งนี้ครั้งเดียว`);
      console.log(created.token);
    }
  };

  switch (sub) {
    case "create": {
      const kind = option(values.kind ?? "custom", AGENT_KINDS, "kind") as AgentKind;
      const created = await api<Created>(b, "POST", "/api/agents", {
        kind,
        name: values.name ?? `${kind}@${machineOf(b)}`,
        host: machineOf(b),
        scope: option(values.scope, AGENT_SCOPES, "scope"),
        role: option(values.role, AGENT_ROLES, "role"),
      });
      return print(created, "สร้าง");
    }
    case "rotate": {
      const id = requireId(positionals[0], "rotate");
      const rotated = await api<Created>(b, "POST", `/api/agents/${encodeURIComponent(id)}/rotate`);
      const record = Object.values(readConnections(b.paths)).find((c) => c.agentId === id);
      if (record && record.kind !== "openbot") {
        // Keep the connected Agent working: put the new token in its config.
        targetFor(record.kind, b.paths.home).write(b.mcpUrl, rotated.token);
        if (!values.json) console.log(`อัปเดต token ใน ${record.where} แล้ว`);
      } else if (record?.kind === "openbot" && !values.json) {
        console.log(`อย่าลืมแก้ Header ใน OpenBot เป็น Authorization: Bearer <token ใหม่>`);
      }
      return print(rotated, "หมุน");
    }
    case "revoke": {
      const id = requireId(positionals[0], "revoke");
      await api(b, "DELETE", `/api/agents/${encodeURIComponent(id)}`);
      const connections = readConnections(b.paths);
      for (const c of Object.values(connections)) {
        if (c.agentId === id) {
          delete connections[c.kind];
          console.log(`ลบ ${SERVER_NAME} ออกจาก ${c.where} เองถ้าไม่ใช้แล้ว`);
        }
      }
      writeConnections(b.paths, connections);
      console.log(`revoke ${id} แล้ว — token ใช้ไม่ได้อีก (ประวัติยังอยู่)`);
      return;
    }
    default:
      throw new ConnectError(TOKEN_USAGE);
  }
}

const TOKEN_USAGE =
  "ใช้: devboard token create [--kind K] [--name N] [--scope S] [--role R] [--json] | rotate <agent-id> | revoke <agent-id>  (ทุกคำสั่งรับ --board <url>)";

function requireId(id: string | undefined, verb: string): string {
  if (!id) throw new ConnectError(`ใช้: devboard token ${verb} <agent-id> (ดู id ได้จาก devboard connect --list หรือหน้า Agents)`);
  return id;
}
