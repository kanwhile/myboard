import type { Database } from "bun:sqlite";
import { BoardError, clip, type Board } from "./board.ts";
import type { AgentDesk } from "./agents.ts";
import { optionalText, type Sprint } from "./domain.ts";
import { currentSprintRow, findSprintRow, toSprint, type SprintRow } from "./sprint-lookup.ts";

/**
 * Board Core — Sprints, shared by every ระบบ. Only the owner creates, edits, starts
 * and closes them (REST); Agents read them (`list_sprints`) and put Tickets in them.
 * A Sprint goes planned → active → closed, and at most one is active: the current Sprint.
 */

export type Sprints = ReturnType<typeof createSprints>;

const MAX_NAME = 80;
const THAI_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

export function createSprints(db: Database, board: Board, desk: AgentDesk, now: () => Date = () => new Date()) {
  function list(): { sprints: Sprint[]; current: Sprint | null } {
    const rows = db.query("SELECT * FROM sprints ORDER BY start_date, id").all() as SprintRow[];
    const current = currentSprintRow(db);
    return { sprints: rows.map(toSprint), current: current ? toSprint(current) : null };
  }

  function get(ref: unknown): Sprint {
    return toSprint(findSprintRow(db, ref));
  }

  /** A new planned Sprint; without a name it is `Sprint N (d–d MMM)`, N one past the highest so far. */
  function create(input: Record<string, unknown>): Sprint {
    rejectUnknownKeys(input, ["name", "start", "end"]);
    const start = requireDate(input.start, "start");
    const end = requireDate(input.end, "end");
    if (end < start) throw new BoardError("invalid", "end ต้องไม่ก่อน start");
    const name = optionalText(input.name, "name", MAX_NAME) || defaultName(start, end);
    requireFreeName(name, null);
    const stamp = now().toISOString();
    const { lastInsertRowid } = db
      .query("INSERT INTO sprints (name, start_date, end_date, state, created_at, updated_at) VALUES (?, ?, ?, 'planned', ?, ?)")
      .run(name, start, end, stamp, stamp);
    const sprint = get(Number(lastInsertRowid));
    desk.recordActivity({ text: `สร้าง ${sprint.name} (${start} – ${end})` });
    return publish(sprint);
  }

  /** The owner renames a Sprint or moves its dates, until it is closed. */
  function update(id: unknown, patch: Record<string, unknown>): Sprint {
    rejectUnknownKeys(patch, ["name", "start", "end"]);
    const row = byId(id);
    if (row.state === "closed") throw new BoardError("conflict", `${row.name} ปิดแล้ว — แก้ไม่ได้`);
    const name = patch.name === undefined ? row.name : optionalText(patch.name, "name", MAX_NAME);
    if (!name) throw new BoardError("invalid", "ต้องระบุ name");
    const start = patch.start === undefined ? row.start_date : requireDate(patch.start, "start");
    const end = patch.end === undefined ? row.end_date : requireDate(patch.end, "end");
    if (end < start) throw new BoardError("invalid", "end ต้องไม่ก่อน start");
    requireFreeName(name, row.id);
    db.query("UPDATE sprints SET name = ?, start_date = ?, end_date = ?, updated_at = ? WHERE id = ?").run(
      name,
      start,
      end,
      now().toISOString(),
      row.id,
    );
    const sprint = get(row.id);
    if (name !== row.name) desk.recordActivity({ text: `เปลี่ยนชื่อ ${row.name} เป็น ${sprint.name}` });
    if (start !== row.start_date || end !== row.end_date) desk.recordActivity({ text: `${sprint.name}: ${start} – ${end}` });
    // Tickets show their Sprint's name.
    if (name !== row.name) {
      for (const ref of refsIn(row.id)) {
        const ticket = board.getTicket(ref);
        board.changes.publish({ type: "ticket.updated", project: ticket.project, data: ticket });
      }
    }
    return publish(sprint);
  }

  /** A planned Sprint becomes the current one; refused while another is active. */
  function start(id: unknown): Sprint {
    const row = byId(id);
    if (row.state === "active") return toSprint(row);
    if (row.state === "closed") throw new BoardError("conflict", `${row.name} ปิดแล้ว — เริ่มใหม่ไม่ได้`);
    const active = currentSprintRow(db);
    if (active) throw new BoardError("conflict", `${active.name} ยังเป็น Sprint ปัจจุบัน — ปิดก่อนแล้วค่อยเริ่ม ${row.name}`);
    db.query("UPDATE sprints SET state = 'active', updated_at = ? WHERE id = ?").run(now().toISOString(), row.id);
    desk.recordActivity({ text: `เริ่ม ${row.name}` });
    return publish(get(row.id));
  }

  /**
   * Close the active Sprint (a planned one is refused). Done Tickets stay in it; every other Ticket goes to `moveTo`
   * (a Sprint that is not closed) or, with `moveTo: null`, out of any Sprint.
   */
  function close(id: unknown, body: Record<string, unknown>): { sprint: Sprint; moved: string[] } {
    rejectUnknownKeys(body, ["moveTo"]);
    const row = byId(id);
    if (row.state === "closed") throw new BoardError("conflict", `${row.name} ปิดแล้ว`);
    if (row.state === "planned") throw new BoardError("conflict", `${row.name} ยังไม่เริ่ม — ปิดได้เฉพาะ Sprint ปัจจุบัน`);
    if (!("moveTo" in body)) {
      throw new BoardError("invalid", "ระบุ moveTo: id ของ Sprint ที่จะรับ Ticket ที่ยังไม่ done หรือ null เพื่อถอดออกจาก Sprint");
    }
    let target: SprintRow | null = null;
    if (body.moveTo !== null) {
      target = byId(body.moveTo);
      if (target.id === row.id) throw new BoardError("invalid", "moveTo ต้องเป็น Sprint อื่น");
      if (target.state === "closed") throw new BoardError("conflict", `${target.name} ปิดแล้ว — ย้าย Ticket ไปไม่ได้`);
    }
    const moved = db.transaction(() => {
      db.query("UPDATE sprints SET state = 'closed', updated_at = ? WHERE id = ?").run(now().toISOString(), row.id);
      return board.moveUnfinishedOutOfSprint(row.id, target?.id ?? null);
    })();
    const where = target ? `ไป ${target.name}` : "ออกจาก Sprint";
    desk.recordActivity({ text: clip(moved.length ? `ปิด ${row.name} — ย้าย ${moved.join(", ")} ${where}` : `ปิด ${row.name}`, 500) });
    return { sprint: publish(get(row.id)), moved };
  }

  function byId(id: unknown): SprintRow {
    if (typeof id === "number" || (typeof id === "string" && /^\d+$/.test(id))) return findSprintRow(db, id);
    throw new BoardError("invalid", "id ของ Sprint ต้องเป็นตัวเลข");
  }

  function refsIn(sprintId: number): string[] {
    return (db.query("SELECT ref FROM tickets WHERE sprint_id = ? ORDER BY id").all(sprintId) as { ref: string }[]).map((r) => r.ref);
  }

  function requireFreeName(name: string, self: number | null) {
    const taken = db.query("SELECT id FROM sprints WHERE name = ? AND id IS NOT ?").get(name, self);
    if (taken) throw new BoardError("conflict", `มี Sprint ชื่อ "${name}" อยู่แล้ว`);
  }

  function defaultName(start: string, end: string): string {
    const names = (db.query("SELECT name FROM sprints").all() as { name: string }[]).map((r) => r.name);
    const top = names.reduce((max, n) => Math.max(max, Number(/^Sprint (\d+)\b/.exec(n)?.[1] ?? 0)), 0);
    return `Sprint ${top + 1} (${dayRange(start, end)})`;
  }

  function publish(sprint: Sprint): Sprint {
    board.changes.publish({ type: "sprint.updated", project: null, data: sprint });
    return sprint;
  }

  return { list, get, create, update, start, close };
}

/** `21–27 ธ.ค.`, or `28 ธ.ค.–3 ม.ค.` across months. */
function dayRange(start: string, end: string): string {
  const [, sm, sd] = start.split("-").map(Number) as [number, number, number];
  const [, em, ed] = end.split("-").map(Number) as [number, number, number];
  return sm === em ? `${sd}–${ed} ${THAI_MONTHS[em - 1]}` : `${sd} ${THAI_MONTHS[sm - 1]}–${ed} ${THAI_MONTHS[em - 1]}`;
}

function requireDate(value: unknown, field: string): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const d = new Date(`${value}T00:00:00Z`);
    if (!Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value) return value;
  }
  throw new BoardError("invalid", `${field} ต้องเป็นวันที่แบบ YYYY-MM-DD`);
}

function rejectUnknownKeys(value: Record<string, unknown>, allowed: string[]) {
  const extra = Object.keys(value).filter((k) => !allowed.includes(k));
  if (extra.length) throw new BoardError("invalid", `Sprint ไม่รับ ${extra.join(", ")} (รับ: ${allowed.join(", ")})`);
}
