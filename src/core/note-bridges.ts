import { BoardError, clip, type Board } from "./board.ts";
import { optionalText, requireText } from "./domain.ts";
import { rejectUnknownKeys } from "./inbox.ts";
import type { AgentDesk } from "./agents.ts";
import type { Inbox } from "./inbox.ts";
import type { Notes } from "./notes.ts";

/**
 * Board Core — bridges between คลังโน้ต and the rest of the board (second
 * brain ticket 04). The owner lifts what is already on the board into a note
 * (a decided todo, a line of their own in the timeline), and grows an idea
 * note into a ระบบ or a planning request for the planner Agent.
 */

export type NoteBridges = ReturnType<typeof createNoteBridges>;

const ACTIVITY_TITLE = 80;

export function createNoteBridges(board: Board, notes: Notes, inbox: Inbox, desk: AgentDesk) {
  function idea(id: unknown) {
    const note = notes.get(id);
    if (note.kind !== "idea") throw new BoardError("conflict", `โน้ต ${note.id} ไม่ใช่ไอเดีย`);
    return note;
  }

  /** `เก็บเป็นโน้ต` on a todo: only a decision the owner has answered. */
  function fromRequest(id: unknown) {
    const r = inbox.get(id);
    if (r.type !== "decision") throw new BoardError("conflict", `todo ${r.id} ไม่ใช่ todo ตัดสินใจ`);
    if (r.status !== "done") throw new BoardError("conflict", `todo ${r.id} ยังไม่ได้ตอบ`);
    const body = [
      r.detail,
      "**ตัวเลือก**",
      r.options.map((o) => `- ${o.label}${o.recommended ? " (แนะนำ)" : ""}`).join("\n"),
      `**คำตอบ:** ${r.answer ?? ""}`,
    ]
      .filter((part) => part.trim() !== "")
      .join("\n\n");
    return notes.lift({ kind: "decision", title: clip(r.title), body, project: r.project, ticket: r.ticket }, `request:${r.id}`);
  }

  /**
   * `เก็บเป็นโน้ต` on a timeline line: only the owner's own lines (not an
   * Agent's, not git's, not what the board logged for an Agent). It may be
   * private, so it starts as a general, owner-only note.
   */
  function fromActivity(id: unknown) {
    const e = desk.findActivity(id);
    if (e.actor !== "me" || e.agent) throw new BoardError("conflict", `บันทึก ${e.id} ไม่ใช่บันทึกของเจ้าของ`);
    const firstLine = e.text.split("\n")[0]!.trim();
    return notes.lift({ kind: "general", title: clip(firstLine, ACTIVITY_TITLE), body: e.text, project: e.project }, `activity:${e.id}`);
  }

  /**
   * `แปลงเป็นระบบ`: a new ระบบ in Idea / Scoping, named after the idea unless
   * the owner names it, and the note now belongs to it.
   */
  function toProject(id: unknown, input: Record<string, unknown>) {
    const note = idea(id);
    rejectUnknownKeys(input, ["code", "name", "category"], "ระบบใหม่");
    const code = requireText(input.code, "code", 32);
    const name = input.name === undefined ? clip(note.title, 120) : requireText(input.name, "name", 120);
    const category = optionalText(input.category, "category", 60);
    const project = board.createProject({ code, name, category, phase: "Idea / Scoping" });
    const linked = notes.update(note.id, { project: project.code }).note;
    desk.recordActivity({ project: project.code, text: `💡 แปลงไอเดีย "${clip(note.title)}" (โน้ต #${note.id}) เป็นระบบ` });
    return { project, note: linked };
  }

  return { fromRequest, fromActivity, toProject };
}
