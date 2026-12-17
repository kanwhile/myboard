import type { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";
import type { ChangeFeed } from "./changes.ts";
import { BoardError } from "./domain.ts";
import { MAX_MACHINE_NAME, RESERVED_MACHINE_NAMES, type Machine, type MachineProject } from "./machine-domain.ts";
import { MACHINE_TOKEN_PREFIX, OFFLINE_AFTER_MS } from "../runner/protocol.ts";

/**
 * Board Core — เครื่อง (ADR-0007): the computers registered to take runs, each
 * with its own token, and whether their ตัวรันประจำเครื่อง is connected.
 *
 * The server machine is not a row here: it runs Tickets directly.
 * A removed เครื่อง keeps its row (runs refer to it) but its token is dead and
 * its name is free to be added again.
 */

export type MachineOptions = {
  /** A เครื่อง not seen for longer than this is not connected (tests). */
  offlineAfterMs?: number;
  /** How often the board looks for machines that dropped out, to tell open pages (tests). */
  sweepMs?: number;
};

type MachineRow = {
  id: number;
  name: string;
  token_hash: string;
  last_seen_at: string | null;
  runner_version: string;
  created_at: string;
  removed_at: string | null;
};

const SWEEP_MS = 5000;

export type Machines = ReturnType<typeof createMachines>;

export function createMachines(
  db: Database,
  changes: ChangeFeed,
  now: () => Date = () => new Date(),
  options: MachineOptions = {},
) {
  const offlineAfterMs = options.offlineAfterMs ?? OFFLINE_AFTER_MS;
  /** Machines open pages currently believe are connected. */
  const shownConnected = new Set<number>();

  function isConnected(row: MachineRow): boolean {
    return row.last_seen_at !== null && now().getTime() - Date.parse(row.last_seen_at) <= offlineAfterMs;
  }

  function toMachine(row: MachineRow): Machine {
    return {
      id: row.id,
      name: row.name,
      connected: isConnected(row),
      lastSeenAt: row.last_seen_at,
      runnerVersion: row.runner_version,
      createdAt: row.created_at,
      projects: reposOf(row.id),
    };
  }

  /** ระบบ a เครื่อง declared it can run. */
  function reposOf(id: number): MachineProject[] {
    return db
      .query(
        `SELECT p.code, r.repo FROM machine_repos r JOIN projects p ON p.id = r.project_id
         WHERE r.machine_id = ? ORDER BY p.code`,
      )
      .all(id) as MachineProject[];
  }

  function projectId(code: unknown): { id: number; code: string } | null {
    if (typeof code !== "string") return null;
    return db.query("SELECT id, code FROM projects WHERE code = ? COLLATE NOCASE").get(code.trim()) as {
      id: number;
      code: string;
    } | null;
  }

  /**
   * A เครื่อง says which ระบบ it holds a repo of. Only the code and the
   * `owner/repo` of its origin are kept: the board never learns the path.
   * `replace` = this is the machine's whole list (sent when its runner connects).
   * Codes the board does not know are skipped and returned.
   */
  function declareRepos(
    id: number,
    list: unknown,
    replace: boolean,
  ): { repos: MachineProject[]; unknown: string[] } {
    if (!Array.isArray(list)) throw new BoardError("invalid", "repos ต้องเป็น array ของ { code, repo }");
    const unknown: string[] = [];
    const before = JSON.stringify(reposOf(id));
    db.transaction(() => {
      if (replace) db.query("DELETE FROM machine_repos WHERE machine_id = ?").run(id);
      for (const item of list) {
        const project = projectId(item?.code);
        if (!project) {
          unknown.push(String(item?.code ?? ""));
          continue;
        }
        db.query(
          `INSERT INTO machine_repos (machine_id, project_id, repo, created_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (machine_id, project_id) DO UPDATE SET repo = excluded.repo`,
        ).run(id, project.id, repoSlug(item.repo), now().toISOString());
      }
    })();
    const repos = reposOf(id);
    if (JSON.stringify(repos) !== before) publish(rowById(id));
    return { repos, unknown };
  }

  /** One ระบบ, from `devboard runner repo add`: unlike the whole list, an unknown code is an error. */
  function declareRepo(id: number, code: string, repo: unknown): MachineProject {
    const project = projectId(code);
    if (!project) throw new BoardError("not-found", `บอร์ดไม่มีระบบ ${code}`);
    declareRepos(id, [{ code: project.code, repo }], false);
    return reposOf(id).find((r) => r.code === project.code)!;
  }

  function forgetRepo(id: number, code: string) {
    const project = projectId(code);
    if (!project) return;
    const { changes: gone } = db.query("DELETE FROM machine_repos WHERE machine_id = ? AND project_id = ?").run(id, project.id);
    if (gone) publish(rowById(id));
  }

  /** The registered เครื่อง that declared this ระบบ. */
  function machinesFor(code: string): Machine[] {
    return listMachines().filter((m) => m.projects.some((p) => p.code === code));
  }

  /** A เครื่อง by id, also one that was removed since (a run still refers to it). */
  function machineById(id: number): { machine: Machine; removed: boolean } | null {
    const row = db.query("SELECT * FROM machines WHERE id = ?").get(id) as MachineRow | null;
    return row && { machine: toMachine(row), removed: row.removed_at !== null };
  }

  function liveRows(): MachineRow[] {
    return db.query("SELECT * FROM machines WHERE removed_at IS NULL ORDER BY name COLLATE NOCASE, id").all() as MachineRow[];
  }

  function findRow(name: string): MachineRow {
    const row = db
      .query("SELECT * FROM machines WHERE name = ? COLLATE NOCASE AND removed_at IS NULL")
      .get(name) as MachineRow | null;
    if (!row) throw new BoardError("not-found", `ไม่พบเครื่อง ${name}`);
    return row;
  }

  function rowById(id: number): MachineRow {
    return db.query("SELECT * FROM machines WHERE id = ?").get(id) as MachineRow;
  }

  /** Tell open pages what a เครื่อง looks like now, and remember what they were told. */
  function publish(row: MachineRow): Machine {
    const machine = toMachine(row);
    if (machine.connected) shownConnected.add(machine.id);
    else shownConnected.delete(machine.id);
    changes.publish({ type: "machine.changed", data: machine });
    return machine;
  }

  function listMachines(): Machine[] {
    return liveRows().map(toMachine);
  }

  function getMachine(name: string): Machine {
    return toMachine(findRow(name));
  }

  /** Register a เครื่อง. The token is returned here and never again. */
  function addMachine(input: Record<string, unknown>): { machine: Machine; token: string } {
    const name = machineName(input.name);
    const taken = db.query("SELECT 1 FROM machines WHERE name = ? COLLATE NOCASE AND removed_at IS NULL").get(name);
    if (taken) throw new BoardError("conflict", `มีเครื่องชื่อ ${name} อยู่แล้ว — ถอดก่อนด้วย devboard machine remove ${name}`);
    const token = MACHINE_TOKEN_PREFIX + randomBytes(32).toString("base64url");
    const { id } = db
      .query("INSERT INTO machines (name, token_hash, created_at) VALUES (?, ?, ?) RETURNING id")
      .get(name, hashToken(token), now().toISOString()) as { id: number };
    return { machine: publish(rowById(id)), token };
  }

  /** Remove a เครื่อง: its token stops working at once. */
  function removeMachine(name: string): Machine {
    const row = findRow(name);
    const machine = { ...toMachine(row), connected: false };
    db.transaction(() => {
      db.query("UPDATE machines SET removed_at = ? WHERE id = ?").run(now().toISOString(), row.id);
      db.query("DELETE FROM machine_repos WHERE machine_id = ?").run(row.id);
    })();
    shownConnected.delete(row.id);
    changes.publish({ type: "machine.removed", data: { id: row.id, name: row.name } });
    return machine;
  }

  /** Resolve a runner's bearer token to its เครื่อง, or reject. Does not count as being seen. */
  function authenticate(token: string | null | undefined): Machine {
    if (!token) throw new BoardError("unauthorized", "ต้องส่ง Authorization: Bearer <token ของเครื่อง>");
    const row = db
      .query("SELECT * FROM machines WHERE token_hash = ? AND removed_at IS NULL")
      .get(hashToken(token)) as MachineRow | null;
    if (!row) throw new BoardError("unauthorized", "token ของเครื่องไม่ถูกต้อง หรือเครื่องถูกถอดแล้ว");
    return toMachine(row);
  }

  /**
   * A request from this machine's runner just arrived: it is connected as of now.
   * Open pages hear about it only when something they show changes.
   */
  function seen(id: number, runnerVersion: string): Machine {
    const before = rowById(id);
    if (before.removed_at !== null) return toMachine(before); // removed while its request was held
    db.query("UPDATE machines SET last_seen_at = ?, runner_version = ? WHERE id = ?").run(
      now().toISOString(),
      runnerVersion,
      id,
    );
    const row = rowById(id);
    if (!shownConnected.has(id) || before.runner_version !== row.runner_version) return publish(row);
    return toMachine(row);
  }

  // Dropping out is time passing, not a write: look for it and tell open pages.
  const sweep = setInterval(() => {
    if (!shownConnected.size) return;
    for (const row of liveRows()) {
      if (shownConnected.has(row.id) && !isConnected(row)) publish(row);
    }
  }, options.sweepMs ?? SWEEP_MS);
  // Machines that were connected before a restart drop out through the same sweep.
  for (const row of liveRows()) if (isConnected(row)) shownConnected.add(row.id);

  return {
    listMachines,
    getMachine,
    addMachine,
    removeMachine,
    authenticate,
    seen,
    reposOf,
    declareRepos,
    declareRepo,
    forgetRepo,
    machinesFor,
    machineById,
    /** A เครื่อง not seen for this long is not connected. */
    offlineAfterMs,
    stop() {
      clearInterval(sweep);
    },
  };
}

function machineName(value: unknown): string {
  const hint = `ชื่อเครื่องใช้ได้เฉพาะ A-Z, a-z, 0-9, จุด, ขีด และขีดล่าง ขึ้นต้นด้วยตัวอักษรหรือตัวเลข ยาวไม่เกิน ${MAX_MACHINE_NAME} ตัว (เช่น macbook-air)`;
  if (typeof value !== "string" || !value.trim()) throw new BoardError("invalid", `ต้องระบุชื่อเครื่อง — ${hint}`);
  const name = value.trim();
  if (name.length > MAX_MACHINE_NAME || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) throw new BoardError("invalid", hint);
  if (RESERVED_MACHINE_NAMES.includes(name.toLowerCase())) {
    throw new BoardError("invalid", `"${name}" หมายถึงเครื่อง server เอง ใช้ชื่ออื่น`);
  }
  return name;
}

/** `owner/repo` as a runner reports it, or "" when its repo has no GitHub origin. */
function repoSlug(value: unknown): string {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string" || value.length > 200 || !/^[\w.-]+\/[\w.-]+$/.test(value)) {
    throw new BoardError("invalid", "repo ต้องเป็น owner/repo ของ origin (หรือเว้นว่าง)");
  }
  return value.toLowerCase();
}

/** Tokens are stored only as a SHA-256 hash. */
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
