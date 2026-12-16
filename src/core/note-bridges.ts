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
   * the owner names it, and the note now belongs to it. Only an idea not yet
   * tied to a ระบบ can become one.
   */
  function toProject(id: unknown, input: Record<string, unknown>) {
    const note = idea(id);
    if (note.project) throw new BoardError("conflict", `โน้ต ${note.id} ผูกกับระบบ ${note.project} อยู่แล้ว`);
    rejectUnknownKeys(input, ["code", "name", "category"], "ระบบใหม่");
    const code = requireText(input.code, "code", 32);
    const name = input.name === undefined ? clip(note.title, 120) : requireText(input.name, "name", 120);
    const category = optionalText(input.category, "category", 60);
    const project = board.createProject({ code, name, category, phase: "Idea / Scoping" });
    const linked = notes.update(note.id, { project: project.code }).note;
    // Agents read Activity (get_project): an owner-only idea shows by id only.
    const what = note.visibility === "agents" ? `ไอเดีย "${clip(note.title)}" (โน้ต #${note.id})` : `ไอเดีย (โน้ต #${note.id})`;
    desk.recordActivity({ project: project.code, text: `💡 แปลง${what} เป็นระบบ` });
    return { project, note: linked };
  }

  /**
   * `ส่งให้ OpenBot วางแผน`: the board logs the send (the owner's line, tied to
   * the planner) and publishes `note.planning`; the waker runs the planner's
   * dispatch (src/core/waker.ts). Only a planner with a dispatch can take it,
   * and only an idea Agents may read (it will `get_note` it).
   */
  function toPlan(id: unknown, input: Record<string, unknown>) {
    const note = idea(id);
    rejectUnknownKeys(input, ["agent"], "การส่งวางแผน");
    if (note.visibility !== "agents") {
      throw new BoardError("conflict", `โน้ต ${note.id} เป็นของเจ้าของเท่านั้น Agent อ่านไม่ได้ — เปลี่ยนเป็น "Agent อ่านได้" ก่อน`);
    }
    if (note.archivedAt) throw new BoardError("conflict", `โน้ต ${note.id} เก็บถาวรแล้ว Agent อ่านไม่ได้ — นำกลับก่อน`);
    const agent = pickPlanner(input.agent);
    const activity = desk.recordWake(agent.id, note.project, `💡 ส่งไอเดีย "${clip(note.title)}" (โน้ต #${note.id}) ให้ ${agent.name} วางแผน`);
    board.changes.publish({ type: "note.planning", project: note.project, data: { note, agent, activity } });
    return { note, agent, activity };
  }

  function pickPlanner(agentId: unknown) {
    const wakeable = desk.listAgents().filter((a) => a.role === "planner" && a.dispatch);
    if (agentId !== undefined) {
      const agent = desk.getAgent(requireText(agentId, "agent", 100));
      if (agent.role !== "planner") throw new BoardError("conflict", `${agent.name} ไม่ใช่ Agent ผู้วางแผน`);
      if (!agent.dispatch) throw new BoardError("conflict", `${agent.name} ไม่มีคำสั่งปลุก (dispatch)`);
      return agent;
    }
    if (wakeable.length === 0) {
      throw new BoardError("conflict", "ไม่มี Agent ผู้วางแผนที่ตั้งคำสั่งปลุก (dispatch) ไว้ — ตั้งได้ที่หน้า Agent");
    }
    if (wakeable.length > 1) {
      throw new BoardError("conflict", `มีผู้วางแผนหลายตัว เลือก agent: ${wakeable.map((a) => `${a.id} (${a.name})`).join(", ")}`);
    }
    return wakeable[0]!;
  }

  return { fromRequest, fromActivity, toProject, toPlan };
}
