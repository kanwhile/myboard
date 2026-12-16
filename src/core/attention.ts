import type { Board } from "./board.ts";
import type { Inbox } from "./inbox.ts";
import type { Project, ProjectFilter } from "./domain.ts";

/**
 * Board Core — Attention Needed: ระบบ ที่ต้องเข้าไปดูก่อน พร้อมเหตุผล.
 * Rules: Health ≠ On Track · นิ่ง ≥ 7 วัน (ยกเว้น Live / On Hold) · มี todo blocking ·
 * มี Ticket หยุดเพราะโควตา (ticket 07).
 */

/** `quotaStopped` lists the refs the owner can put back in the queue from the card. */
export type AttentionItem = Project & { reasons: string[]; quotaStopped: string[] };

export function createAttention(board: Board, inbox: Inbox) {
  /** `filter` narrows the ระบบ looked at, as for the ระบบ list (ticket 10). */
  function list(filter: ProjectFilter = {}): AttentionItem[] {
    const todos = inbox.summary().byProject;
    const stopped: Record<string, string[]> = {};
    for (const status of ["in-progress", "in-review"] as const) {
      for (const t of board.listTicketsByStatus(status)) {
        if (t.quotaStop) (stopped[t.project] ??= []).push(t.ref);
      }
    }
    const out: AttentionItem[] = [];
    for (const p of board.listProjects(filter)) {
      const reasons: string[] = [];
      if (p.health !== "On Track") reasons.push(p.health);
      if (p.stale) reasons.push(`นิ่ง ${p.daysSinceUpdate} วัน`);
      const waiting = todos[p.code]?.blocking ?? 0;
      if (waiting > 0) reasons.push(`Agent รอคุณ ${waiting} เรื่อง`);
      const quotaStopped = stopped[p.code] ?? [];
      if (quotaStopped.length) reasons.push(`หยุดเพราะโควตา ${quotaStopped.length} ใบ`);
      if (reasons.length) out.push({ ...p, reasons, quotaStopped });
    }
    return out;
  }

  return { list };
}

export type Attention = ReturnType<typeof createAttention>;
