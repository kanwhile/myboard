import type { Board } from "./board.ts";
import type { Inbox } from "./inbox.ts";
import type { Project, ProjectFilter } from "./domain.ts";

/**
 * Board Core — Attention Needed: ระบบ ที่ต้องเข้าไปดูก่อน พร้อมเหตุผล.
 * Rules: Health ≠ On Track · นิ่ง ≥ 7 วัน (ยกเว้น Live / On Hold) · มี todo blocking.
 * Ticket 07 adds quotaStop.
 */

export type AttentionItem = Project & { reasons: string[] };

export function createAttention(board: Board, inbox: Inbox) {
  /** `filter` narrows the ระบบ looked at, as for the ระบบ list (ticket 10). */
  function list(filter: ProjectFilter = {}): AttentionItem[] {
    const todos = inbox.summary().byProject;
    const out: AttentionItem[] = [];
    for (const p of board.listProjects(filter)) {
      const reasons: string[] = [];
      if (p.health !== "On Track") reasons.push(p.health);
      if (p.stale) reasons.push(`นิ่ง ${p.daysSinceUpdate} วัน`);
      const waiting = todos[p.code]?.blocking ?? 0;
      if (waiting > 0) reasons.push(`Agent รอคุณ ${waiting} เรื่อง`);
      if (reasons.length) out.push({ ...p, reasons });
    }
    return out;
  }

  return { list };
}

export type Attention = ReturnType<typeof createAttention>;
