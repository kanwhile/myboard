import type { Database } from "bun:sqlite";
import { BoardError, type Sprint, type SprintState } from "./domain.ts";

/**
 * Finding a Sprint by what the owner or an Agent names it with. Kept apart from
 * sprints.ts so Ticket rules can check a Sprint without depending on the Board.
 */

export type SprintRow = {
  id: number;
  name: string;
  start_date: string;
  end_date: string;
  state: SprintState;
  created_at: string;
  updated_at: string;
};

export function toSprint(row: SprintRow): Sprint {
  return {
    id: row.id,
    name: row.name,
    start: row.start_date,
    end: row.end_date,
    state: row.state,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** The current Sprint (the one active), or null. */
export function currentSprintRow(db: Database): SprintRow | null {
  return db.query("SELECT * FROM sprints WHERE state = 'active' ORDER BY id LIMIT 1").get() as SprintRow | null;
}

/** A Sprint id as sent: a number or digits. */
export function isSprintId(ref: unknown): ref is number | string {
  return typeof ref === "number" || (typeof ref === "string" && /^\d+$/.test(ref.trim()));
}

/**
 * A Sprint by its id (number or digits), its exact name, or "current".
 * `not-found` when nothing matches, including "current" while no Sprint is active.
 */
export function findSprintRow(db: Database, ref: unknown): SprintRow {
  if (isSprintId(ref)) {
    const row = db.query("SELECT * FROM sprints WHERE id = ?").get(Number(ref)) as SprintRow | null;
    if (!row) throw new BoardError("not-found", `ไม่พบ Sprint ${ref}`);
    return row;
  }
  if (typeof ref !== "string" || ref.trim() === "") {
    throw new BoardError("invalid", 'sprint ต้องเป็น id, ชื่อ Sprint หรือ "current"');
  }
  const name = ref.trim();
  if (name === "current") {
    const row = currentSprintRow(db);
    if (!row) throw new BoardError("not-found", "ยังไม่มี Sprint ปัจจุบัน — เจ้าของต้องเริ่ม Sprint ก่อน");
    return row;
  }
  const row = db.query("SELECT * FROM sprints WHERE name = ? ORDER BY id DESC LIMIT 1").get(name) as SprintRow | null;
  if (!row) throw new BoardError("not-found", `ไม่พบ Sprint ชื่อ "${name}"`);
  return row;
}

/** A Sprint a Ticket may be put in: any that is not closed. */
export function openSprintRow(db: Database, ref: unknown): SprintRow {
  const row = findSprintRow(db, ref);
  if (row.state === "closed") throw new BoardError("conflict", `${row.name} ปิดแล้ว — ใส่ Ticket ไม่ได้`);
  return row;
}
