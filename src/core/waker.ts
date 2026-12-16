import type { AgentDesk } from "./agents.ts";
import type { ChangeFeed } from "./changes.ts";
import type { ActivityEntry, Agent } from "./agent-domain.ts";
import type { Inbox } from "./inbox.ts";
import type { Note } from "./note-domain.ts";
import type { Plan } from "./plan-domain.ts";
import type { InboxRequest } from "./request-domain.ts";

/**
 * Board Core — waking an Agent (ticket 09).
 *
 * When the owner closes an Agent's last open blocking todo, sends a plan back, or sends an
 * idea note to plan, the board runs
 * the Agent's dispatch command (an argv prefix such as
 * `openbot-cli run <agent>`) with `<message> --id <key>` appended. Agents with
 * no dispatch are left alone; they check with `get_request` / `get_plan`.
 *
 * The command runs in the background: closing the todo never waits for it and
 * never fails because of it. The outcome lands in Activity ("⏰ …").
 */

export type WakeOptions = {
  /** After this long a still-running command counts as started; it is left running. Default 30 s. */
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_REASON = 300;

export type Waker = ReturnType<typeof createWaker>;

export function createWaker(desk: AgentDesk, inbox: Inbox, changes: ChangeFeed, options: WakeOptions = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  /** Wake-ups whose outcome is not logged yet; `stop()` lets them go. */
  const inFlight = new Set<Promise<unknown>>();
  const stopping = new AbortController();

  inbox.onResolved((request) => {
    if (!request.blocking || !request.agent) return;
    // Wake only when nothing else blocks the Agent, so it can carry on (spec story 67).
    if (inbox.isBlocked(request.agent.id)) return;
    wake(request.agent.id, request.project, todoMessage(request), `todo-${request.id}`);
  });

  changes.subscribe((change) => {
    if (change.type === "note.planning") {
      // The owner sent an idea note to the planner (second brain ticket 04).
      const { note, agent, activity } = change.data as { note: Note; agent: Agent; activity: ActivityEntry };
      wake(agent.id, note.project, ideaMessage(note), `note-${note.id}-${activity.id}`);
      return;
    }
    if (change.type !== "plan.revising") return;
    const plan = change.data as Plan;
    if (!plan.agent) return;
    wake(plan.agent.id, plan.project, planMessage(plan), `plan-${plan.id}-${Date.parse(plan.updatedAt)}`);
  });

  function todoMessage(r: InboxRequest): string {
    const where = [r.project && `ระบบ ${r.project}`, r.ticket && `Ticket ${r.ticket}`].filter(Boolean).join(" · ");
    return (
      `เจ้าของทำ todo #${r.id} "${r.title}" เสร็จแล้ว → ${r.answer ?? "เสร็จ"}` +
      (where ? ` (${where})` : "") +
      ` — เช็กด้วย get_request(${r.id}) แล้วทำงานต่อ`
    );
  }

  function planMessage(p: Plan): string {
    return (
      `เจ้าของส่งแผน #${p.id} "${p.title}" (ระบบ ${p.project}) กลับให้แก้: ${p.feedback}` +
      ` — อ่านด้วย get_plan(${p.id}) แล้วส่งฉบับแก้ด้วย revise_plan`
    );
  }

  function ideaMessage(n: Note): string {
    return (
      `เจ้าของส่งไอเดีย โน้ต #${n.id} "${n.title}"${n.project ? ` (ระบบ ${n.project})` : ""} ให้วางแผน` +
      ` — อ่านด้วย get_note(${n.id}) แล้วส่งแผนด้วย create_plan (newProject สำหรับระบบใหม่ หรือ project ที่มีอยู่)`
    );
  }

  /** Run the Agent's dispatch, if it has one, and log the outcome. Never throws. */
  function wake(agentId: string, project: string | null, message: string, key: string): void {
    let name: string;
    let dispatch: string[] | null;
    try {
      const agent = desk.getAgent(agentId); // revoked Agents are not found
      name = agent.name;
      dispatch = agent.dispatch;
    } catch {
      return;
    }
    if (!dispatch) return;
    const argv = [...dispatch, message, "--id", key];
    const log = (text: string) => {
      if (stopping.signal.aborted) return; // the database may be closed
      try {
        desk.recordWake(agentId, project, text);
      } catch (err) {
        console.error("wake: could not log", err);
      }
    };
    const pending = run(argv).then((outcome) => {
      if (outcome.ok) log(`⏰ ปลุก ${name} แล้ว (${key})${outcome.running ? " — คำสั่งยังทำงานอยู่" : ""}`);
      else log(`⏰ ปลุก ${name} ไม่สำเร็จ (${key}): ${outcome.reason}`);
      outcome.later?.then((late) => {
        if (!late.ok) log(`⏰ คำสั่งปลุก ${name} จบด้วยข้อผิดพลาด (${key}): ${late.reason}`);
      });
    });
    inFlight.add(pending);
    void pending.finally(() => inFlight.delete(pending));
  }

  type Outcome = { ok: true; running?: boolean; later?: Promise<Outcome> } | { ok: false; reason: string; later?: undefined };

  /** Spawn with an argv array (no shell). Resolves at exit, or at the timeout with the process left running. */
  async function run(argv: string[]): Promise<Outcome> {
    let proc: ReturnType<typeof Bun.spawn>;
    try {
      proc = Bun.spawn(argv, { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
    } catch (err) {
      return { ok: false, reason: spawnError(argv[0]!, err) };
    }
    const finished: Promise<Outcome> = (async () => {
      const stderr = await new Response(proc.stderr as ReadableStream).text().catch(() => "");
      const code = await proc.exited;
      if (code === 0) return { ok: true };
      const tail = stderr.trim().slice(-MAX_REASON);
      return { ok: false, reason: `exit ${code}${tail ? `: ${tail}` : ""}` };
    })();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onStop = () => {};
    const timedOut = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), timeoutMs);
      onStop = () => resolve("timeout");
      stopping.signal.addEventListener("abort", onStop, { once: true });
    });
    const first = await Promise.race([finished, timedOut]);
    clearTimeout(timer);
    stopping.signal.removeEventListener("abort", onStop);
    // Stopping leaves the command running, like a timeout; nothing is logged any more.
    if (first === "timeout") return { ok: true, running: true, later: finished };
    return first;
  }

  /** Board shutdown: stop waiting for wake-ups (their commands keep running) and log nothing more. */
  async function stop(): Promise<void> {
    stopping.abort();
    await Promise.allSettled([...inFlight]);
  }

  return { wake, stop };
}

function spawnError(command: string, err: unknown): string {
  const code = (err as { code?: string }).code;
  if (code === "ENOENT") return `ไม่พบคำสั่ง ${command}`;
  if (code === "EACCES") return `ไม่มีสิทธิ์รัน ${command}`;
  return err instanceof Error ? err.message.slice(0, MAX_REASON) : String(err);
}
