import { BoardError, type Board } from "./board.ts";
import type { AgentDesk } from "./agents.ts";
import type { Inbox } from "./inbox.ts";
import {
  PICK_STEP_LABELS,
  PICK_STEPS,
  PR_STATES,
  nextUatBranch,
  prNeedsFix,
  SECTION,
  TICKET_STATUSES,
  TICKET_TYPES,
  type QueueView,
  type ReviewNext,
  type Ticket,
  type TicketPr,
  type TicketStatus,
} from "./domain.ts";
import type { WorkReport } from "./tickets.ts";
import type { Agent } from "./agent-domain.ts";
import { UAT } from "./request-domain.ts";
import { parseOptions } from "./write-back.ts";
import { taskQueueConfig } from "./task-queue-config.ts";
import { TOO_LARGE, attachmentNoun } from "./attachments.ts";
import { MAX_ATTACHMENT_BYTES, UAT_CHANGES } from "./domain.ts";

/**
 * Where an Agent may move a Ticket (spec: State machine ของ Ticket).
 * Everything else — approving drafts, answering unclear, re-queueing, closing — is the owner's.
 * A merged PR (the owner approves the "รีวิวและ merge PR" todo, or merged it on GitHub —
 * pr-sync.ts) moves `in-review` to `on-staging`, or to `done` for a ระบบ without a staging link;
 * only the owner's UAT todo takes a Ticket out of `on-staging` (ADR-0008).
 */
export const AGENT_MOVES: Record<TicketStatus, TicketStatus[]> = {
  draft: [],
  queued: ["in-progress"],
  "in-progress": ["in-review", "unclear"],
  "in-review": [],
  // UAT is the owner's: a merge brings a Ticket here, the owner's ผ่าน / ขอแก้ takes it out.
  "on-staging": [],
  // pick-task writes `## รอเจ้าของตัดสิน` during self-review and still opens its PR.
  unclear: ["in-review"],
  done: [],
};

/** `source` of the "รีวิวและ merge PR" todo filed for a Ticket in review. */
export const REVIEW_PR = "review-pr";


/** The UAT todo's detail when the Agent wrote no `## วิธีทดสอบบน staging`. */
const NO_UAT_STEPS = "ไม่มีวิธีทดสอบ — ทดสอบตาม acceptance criteria";

/**
 * Board Core — the `devboard` tracker of /run-task-queue and /pick-task:
 * read the queue, read a card, move it through the Agent state machine,
 * and record what pick-task reports (branch, worktree, tab, step, PR).
 */

export type Tracker = ReturnType<typeof createTracker>;

/**
 * `cannotRun`: why "รัน" would be refused for a Ticket now — the runner's rule
 * (runner.ts), handed in so the คิว shows the board's words.
 */
export function createTracker(board: Board, desk: AgentDesk, inbox: Inbox, cannotRun: (ref: string) => string | null = () => null) {
  /**
   * `list_cards`: Tickets in one status. The queue leaves out Tickets still blocked.
   * Optional filters: `sprint` (id, exact name or "current"; "current" with no active
   * Sprint lists nothing), `assignee` (the whole name, any case) and `type`.
   */
  function listCards(status: unknown, project?: unknown, filters: { sprint?: unknown; assignee?: unknown; type?: unknown } = {}): Ticket[] {
    const s = oneOf(status, TICKET_STATUSES, "status");
    const code = given(project) ? String(project) : null;
    let sprintId: number | null = null;
    if (given(filters.sprint)) {
      const sprint = String(filters.sprint).trim() === "current" ? board.currentSprint() : board.findSprint(filters.sprint);
      if (!sprint) return [];
      sprintId = sprint.id;
    }
    const type = given(filters.type) ? oneOf(filters.type, TICKET_TYPES, "type") : null;
    const assignee = given(filters.assignee) ? text(filters.assignee, "assignee", 200).toLowerCase() : null;
    const cards = board
      .listTicketsByStatus(s, code)
      .filter((t) => sprintId === null || t.sprint?.id === sprintId)
      .filter((t) => type === null || t.type === type)
      .filter((t) => assignee === null || t.by.toLowerCase() === assignee);
    return s === "queued" ? cards.filter((t) => !t.blocked) : cards;
  }

  /**
   * `set_card_fields`: an Agent sets or clears (null) the Sprint, รอบ UAT, รอบ Prod,
   * Severity, Type or Assignee of a Ticket. Never the status. One Activity line per change.
   */
  function setCardFields(agentId: string, ref: unknown, input: Record<string, unknown>) {
    const agent = desk.getAgent(agentId);
    desk.authorize(agent, "write");
    const extra = Object.keys(input).filter((k) => k !== "ref" && !CARD_FIELDS.includes(k as (typeof CARD_FIELDS)[number]));
    if (extra.length) {
      throw new BoardError("invalid", `set_card_fields ไม่รับ ${extra.join(", ")} (รับ: ${CARD_FIELDS.join(", ")}) — เปลี่ยนสถานะใช้ set_card_status`);
    }
    const before = board.getTicket(requireRef(ref));
    const patch: Record<string, unknown> = {};
    for (const key of CARD_FIELDS) {
      if (input[key] === undefined) continue;
      if (key === "assignee") patch.by = input.assignee === null ? "" : text(input.assignee, "assignee", 200);
      else patch[key] = input[key];
    }
    if (Object.keys(patch).length === 0) throw new BoardError("invalid", `ส่งอย่างน้อยหนึ่งช่อง: ${CARD_FIELDS.join(", ")}`);
    const after = desk.updateTicketAs(agent, before.ref, patch);
    return { card: board.getTicket(after.ref) };
  }

  /**
   * `get_card`: the Ticket plus what pick-task needs around it for task.md —
   * where the ระบบ lives, its ขั้นถัดไป, and the state of each blocker.
   */
  function getCard(ref: unknown) {
    const card = board.getTicket(requireRef(ref));
    const project = board.getProject(card.project);
    return {
      card,
      project: { code: project.code, name: project.name, repo: project.links.repo, nextFocus: project.nextFocus },
      blockedBy: card.blockedBy.map((r) => {
        const t = board.getTicket(r);
        return { ref: t.ref, title: t.title, status: t.status };
      }),
    };
  }

  /**
   * `set_card_status`: an Agent moves a Ticket, only along AGENT_MOVES.
   * Picking up (→ in-progress) is refused while the Ticket is blocked.
   * No Agent move reaches `done`: the owner closes a Ticket by approving its PR review.
   */
  function setCardStatus(agentId: string, ref: unknown, status: unknown) {
    const agent = desk.getAgent(agentId);
    desk.authorize(agent, "write");
    const card = board.getTicket(requireRef(ref));
    const to = oneOf(status, TICKET_STATUSES, "status");
    if (to === card.status) return { card };
    if (!AGENT_MOVES[card.status].includes(to)) {
      const allowed = AGENT_MOVES[card.status];
      throw new BoardError(
        "conflict",
        `Agent ย้าย ${card.ref} จาก ${card.status} ไป ${to} ไม่ได้` +
          (allowed.length ? ` (ไปได้: ${allowed.join(", ")})` : " — รอเจ้าของจัดการ"),
      );
    }
    if (to === "in-progress" && card.blocked) {
      const waiting = card.blockedBy.filter((r) => board.getTicket(r).status !== "done");
      throw new BoardError("conflict", `${card.ref} ยังถูกบล็อก — รอ ${waiting.join(", ")} เสร็จก่อน`);
    }
    const patch: { status: typeof to; by?: string } = { status: to };
    if (to === "in-progress" && !card.by) patch.by = agent.name;
    // Picking up an unassigned Ticket makes the Agent its Assignee; that is part of the move, so it gets no Activity line of its own.
    const moved = board.updateTicket(card.ref, patch, agent.name);
    desk.logProgress(agent.id, card.project, `${card.ref} ${card.status} → ${to}`);
    if (to === "in-progress") desk.setWorkState(agent.id, "working", `${card.ref} ${card.title}`);
    fileReview(agent, moved);
    return { card: board.getTicket(moved.ref) };
  }

  /**
   * A Ticket in review with an open PR gets one "รีวิวและ merge PR" todo
   * (spec: in-progress → in-review สร้าง todo approve). Called after either
   * report, since pick-task may link the PR before or after moving the Ticket.
   */
  function fileReview(agent: Agent, card: Ticket) {
    if (card.status !== "in-review" || card.pr?.state !== "OPEN") return;
    inbox.fileForAgent(agent.id, {
      type: "approve",
      project: card.project,
      ticket: card.ref,
      title: `รีวิวและ merge PR #${card.pr.number} · ${card.ref} ${card.title}`,
      detail: `ผ่าน = merge ใน GitHub แล้วบอร์ดย้าย ${card.ref} ไปทดสอบบน staging (ระบบที่ไม่มี staging ปิดเป็น done) — หรือติ๊กหลัง merge · ไม่ผ่าน = กดขอแก้ แล้วกดรันให้ Agent แก้ใน PR เดิม`,
      where: card.pr.url ? { url: card.pr.url } : {},
      source: REVIEW_PR,
      once: true,
      toast: `PR #${card.pr.number} ของ ${card.ref} รอคุณรีวิว`,
    });
  }

  // The owner reviewed the PR: approve → done + MERGED; changes → CHANGES_REQUESTED, still in review.
  inbox.onResolved((request, verdict) => {
    if (request.source !== REVIEW_PR || !request.ticket) return;
    const card = board.getTicket(request.ticket);
    if (card.status !== "in-review" || !card.pr) return;
    if (verdict.approved) {
      closeMerged(card, card.pr);
    } else {
      board.recordTicketWork(card.ref, { pr: { ...card.pr, state: "CHANGES_REQUESTED" } });
      board.appendTicketSection(card.ref, SECTION.changes, `PR #${card.pr.number}: ${request.answer ?? ""}`, "owner");
      desk.recordActivity({ project: card.project, text: `${card.ref} PR #${card.pr.number} → CHANGES_REQUESTED` });
    }
  });

  /**
   * The one place a merged PR moves its Ticket, whether GitHub said so (pr-sync) or the
   * owner ticked the review todo: a ระบบ with a staging link → on-staging + a UAT todo,
   * one without → done (ADR-0008).
   */
  function closeMerged(card: Ticket, pr: TicketPr) {
    // The fix round after UAT, if one was open, ends with its PR merged.
    board.recordTicketWork(card.ref, { pr: { ...pr, state: "MERGED" }, uatBranch: "" });
    desk.recordActivity({ project: card.project, text: `${card.ref} PR #${pr.number} → MERGED` });
    const staging = board.getProject(card.project).links.staging;
    if (!staging) {
      board.updateTicket(card.ref, { status: "done" }, "owner");
      return;
    }
    board.updateTicket(card.ref, { status: "on-staging" }, "owner");
    desk.recordActivity({ project: card.project, text: `${card.ref} → ทดสอบบน staging` });
    fileUat(board.getTicket(card.ref), staging);
  }

  /** One "ทดสอบบน staging" todo per merge, filed by the board with the Agent's test steps. */
  function fileUat(card: Ticket, staging: string) {
    const steps = card.sections.filter((s) => s.heading === SECTION.uatSteps).at(-1)?.body;
    inbox.fileForBoard({
      type: "approve",
      project: card.project,
      ticket: card.ref,
      title: `ทดสอบบน staging · ${card.ref} ${card.title}`,
      detail: steps || NO_UAT_STEPS,
      where: /^https?:\/\//i.test(staging) ? { url: staging } : { place: staging },
      source: UAT,
      once: true,
      toast: `${card.ref} merge แล้ว — ทดสอบบน staging`,
    });
  }

  /** GitHub says the PR was merged: close its review todo and the Ticket, unless either moved on meanwhile. */
  function prMerged(ref: string, number: number) {
    const card = board.getTicket(ref);
    if (card.status !== "in-review" || card.pr?.number !== number) return;
    const todo = inbox.openForTicket(ref).find((r) => r.source === REVIEW_PR);
    if (todo) inbox.resolve(todo.id, {});
    else closeMerged(card, card.pr);
  }

  // The owner tried it on staging: ผ่าน → done; ขอแก้ → their words under ขอแก้จากเจ้าของ, back to in-progress.
  // Only while the Ticket still waits for UAT.
  inbox.onResolved((request, verdict) => {
    if (request.source !== UAT || !request.ticket) return;
    const card = board.getTicket(request.ticket);
    if (card.status !== "on-staging") return;
    if (verdict.approved) {
      board.updateTicket(card.ref, { status: "done" }, "owner");
      desk.recordActivity({ project: card.project, text: `${card.ref} UAT ผ่าน` });
    } else {
      const words = (request.answer ?? "").replace(/^ขอแก้:\s*/, "");
      const pr = card.pr ? ` (PR #${card.pr.number})` : "";
      board.appendTicketSection(card.ref, SECTION.changes, `${UAT_CHANGES}${pr}: ${words}`, "owner");
      // The fix round is the Ticket's from now on, whatever its status meanwhile (ADR-0008).
      board.recordTicketWork(card.ref, { uatBranch: nextUatBranch(card) });
      board.updateTicket(card.ref, { status: "in-progress" }, "owner");
      desk.recordActivity({ project: card.project, text: `${card.ref} UAT ขอแก้` });
    }
  });

  // A Ticket out of on-staging (the owner moved it by hand) leaves no UAT todo behind.
  board.changes.subscribe((change) => {
    if (change.type !== "ticket.updated") return;
    const card = change.data as Ticket;
    if (card.status === "on-staging") return;
    for (const todo of inbox.openForTicket(card.ref)) {
      if (todo.source === UAT) inbox.dismiss(todo.id, `ปิดเอง — ${card.ref} ย้ายออกจากทดสอบบน staging แล้ว`);
    }
  });

  /**
   * `report_card`: pick-task says where it works (branch, worktree, herdr tab,
   * account/model) and which step it is on. A new step lands in Activity.
   */
  function reportCard(agentId: string, ref: unknown, input: Record<string, unknown>) {
    const agent = desk.getAgent(agentId);
    desk.authorize(agent, "write");
    const card = board.getTicket(requireRef(ref));
    const work: WorkReport = {};
    for (const key of ["branch", "worktree", "tab", "model"] as const) {
      if (input[key] !== undefined && input[key] !== null) work[key] = text(input[key], key, 200);
    }
    if (input.step !== undefined && input.step !== null) work.step = oneOf(input.step, PICK_STEPS, "step");
    if (Object.keys(work).length === 0) {
      throw new BoardError("invalid", "ส่งอย่างน้อยหนึ่งช่อง: branch, worktree, tab, model, step");
    }
    const updated = board.recordTicketWork(card.ref, work);
    if (work.step && work.step !== card.step) {
      const n = PICK_STEPS.indexOf(work.step) + 1;
      desk.logProgress(agent.id, card.project, `${card.ref}: ขั้นตอน ${n}/${PICK_STEPS.length} ${PICK_STEP_LABELS[work.step]}`);
    }
    return { card: updated };
  }

  /** `set_card_pr`: link the Ticket's PR or update its state. A new PR is announced to the owner. */
  function setCardPr(agentId: string, ref: unknown, input: Record<string, unknown>) {
    const agent = desk.getAgent(agentId);
    desk.authorize(agent, "write");
    const card = board.getTicket(requireRef(ref));
    const number = input.number;
    if (typeof number !== "number" || !Number.isInteger(number) || number < 1) {
      throw new BoardError("invalid", "number ต้องเป็นเลข PR (จำนวนเต็มบวก)");
    }
    const state = oneOf(input.state, PR_STATES, "state");
    let url = card.pr?.number === number ? card.pr.url : "";
    if (input.url !== undefined && input.url !== null && input.url !== "") {
      url = text(input.url, "url", 500);
      if (!/^https?:\/\//i.test(url)) throw new BoardError("invalid", "url ต้องขึ้นต้นด้วย http:// หรือ https://");
    }
    const updated = board.recordTicketWork(card.ref, { pr: { number, state, url } });
    if (card.pr?.number !== number) {
      desk.logProgress(agent.id, card.project, `${card.ref} เปิด PR #${number} (${state})`);
      board.changes.publish({
        type: "pr.opened",
        project: card.project,
        data: updated,
        toast: `${agent.name} เปิด PR #${number} ของ ${card.ref}`,
      });
    } else if (card.pr.state !== state) {
      desk.logProgress(agent.id, card.project, `${card.ref} PR #${number} → ${state}`);
    }
    fileReview(agent, updated);
    return { card: board.getTicket(card.ref) };
  }

  /**
   * `append_card_section`: pick-task writes back under a heading. The heading
   * may come with or without `## `; it is stored without it.
   */
  function appendCardSection(agentId: string, ref: unknown, heading: unknown, body: unknown) {
    const agent = desk.getAgent(agentId);
    desk.authorize(agent, "write");
    const card = board.getTicket(requireRef(ref));
    const h = sectionHeading(heading);
    const b = text(body, "body", MAX_SECTION_BODY);
    if (!b) throw new BoardError("invalid", "ต้องระบุ body (ข้อความใต้หัวข้อ)");
    board.appendTicketSection(card.ref, h, b, agent.name);
    desk.logProgress(agent.id, card.project, `${card.ref}: เขียนกลับ ## ${h}`);

    if (h === SECTION.question || h === SECTION.ownerDecision) {
      // pick-task stops on an in-progress Ticket; in review it keeps going and the PR stays open.
      const stops = card.status === "in-progress";
      if (stops) {
        board.updateTicket(card.ref, { status: "unclear" }, agent.name);
        desk.logProgress(agent.id, card.project, `${card.ref} in-progress → unclear`);
      }
      const request = inbox.fileForAgent(agent.id, {
        type: "decision",
        project: card.project,
        ticket: card.ref,
        title: `${card.ref} ${h}: ${card.title}`,
        detail: b,
        options: parseOptions(b),
        blocking: stops,
        source: `## ${h}`,
        toast: `${agent.name} ${h === SECTION.question ? "ถาม" : "ขอให้ตัดสิน"} ${card.ref}`,
      });
      return { card: board.getTicket(card.ref), request };
    }
    if (h === SECTION.quotaStop && (card.status === "in-progress" || card.status === "in-review")) {
      // pick-task leaves the status as is and ends; the owner puts it back when quota returns.
      board.setTicketQuotaStop(card.ref, true);
      desk.setWorkState(agent.id, "idle", `หยุดเพราะโควตา: ${card.ref}`);
      board.changes.publish({
        type: "ticket.quota-stopped",
        project: card.project,
        data: board.getTicket(card.ref),
        toast: `${card.ref} หยุดเพราะโควตา`,
      });
    }
    return { card: board.getTicket(card.ref) };
  }

  /**
   * The owner's "ใส่กลับเข้าคิว" after a quota stop. An in-progress Ticket goes
   * back to queued; one stopped while fixing its PR stays in review, where the
   * next /run-task-queue round picks it up from the PR state.
   */
  function requeue(ref: unknown) {
    const card = board.getTicket(requireRef(ref));
    if (!card.quotaStop) throw new BoardError("conflict", `${card.ref} ไม่ได้หยุดเพราะโควตา`);
    const ticket =
      card.status === "in-progress"
        ? board.updateTicket(card.ref, { status: "queued" }, "owner")
        : board.setTicketQuotaStop(card.ref, false);
    desk.recordActivity({ project: card.project, text: `ใส่ ${card.ref} กลับเข้าคิว` });
    return { ticket };
  }

  // The owner answered a question pick-task wrote back: the answer goes on the
  // Ticket, and once nothing else is open the Ticket goes back in the queue.
  inbox.onResolved((request) => {
    if (!request.ticket || !DECISION_SOURCES.includes(request.source ?? "")) return;
    board.appendTicketSection(
      request.ticket,
      SECTION.answer,
      `ตอบ ${request.source} (todo #${request.id}): ${request.answer ?? ""}`,
      "owner",
    );
    const card = board.getTicket(request.ticket);
    const pending = inbox.openForTicket(card.ref).some((r) => DECISION_SOURCES.includes(r.source ?? ""));
    if (card.status === "unclear" && !pending) {
      board.updateTicket(card.ref, { status: "queued" }, "owner");
    }
  });

  /**
   * `get_card_attachment`: one image of the Ticket, with its bytes, so the Agent
   * can look at it. An attachment of another Ticket counts as not found.
   */
  function getCardAttachment(ref: unknown, id: unknown) {
    return board.readTicketAttachment(requireRef(ref), id);
  }

  /**
   * `attach_card_file`: the Agent attaches a file under its own name — an
   * image as base64 `data` (e.g. a screenshot from verify), or a .md / .html
   * as `text` (or base64 `data`); a text file needs a filename for its type.
   * Removing one is the owner's.
   */
  function attachCardFile(agentId: string, ref: unknown, input: { data?: unknown; text?: unknown; filename?: unknown }) {
    const agent = desk.getAgent(agentId);
    desk.authorize(agent, "write");
    const card = board.getTicket(requireRef(ref));
    const hasData = input.data !== undefined && input.data !== null;
    const hasText = input.text !== undefined && input.text !== null;
    if (hasData === hasText) throw new BoardError("invalid", "ส่ง data (base64) หรือ text อย่างใดอย่างหนึ่ง");
    let bytes: Uint8Array;
    if (hasText) {
      if (typeof input.text !== "string") throw new BoardError("invalid", "text ต้องเป็นข้อความ");
      if (typeof input.filename !== "string" || !input.filename.trim()) {
        throw new BoardError("invalid", "ส่ง text ต้องระบุ filename เช่น notes.md หรือ report.html");
      }
      bytes = new TextEncoder().encode(input.text);
    } else bytes = decodeBase64(input.data);
    const { attachment } = board.addTicketAttachment(card.ref, { bytes, filename: input.filename }, agent.name);
    desk.logProgress(agent.id, card.project, `${card.ref}: แนบ${attachmentNoun(attachment.mime)} "${attachment.filename}"`);
    return { attachment, card: board.getTicket(card.ref) };
  }

  /** `get_card_pr`: the Ticket's PR (or null) and where the Ticket stands. */
  function getCardPr(ref: unknown) {
    const card = board.getTicket(requireRef(ref));
    return { ref: card.ref, status: card.status, pr: card.pr, ci: card.ci };
  }

  /**
   * The owner's "หยิบ Ticket นี้" (or a drag from ต้องทำ to กำลังทำ): the Ticket
   * goes in-progress and the board records the `/pick-task <ref>` command to run.
   * Same rules as an Agent picking up: it must be queued and not blocked.
   */
  function pick(ref: unknown) {
    const card = board.getTicket(requireRef(ref));
    if (card.status !== "queued") {
      throw new BoardError("conflict", `${card.ref} ไม่ได้อยู่ในคิว (สถานะ ${card.status}) — หยิบได้เฉพาะ Ticket ที่ queued`);
    }
    const waiting = waitingOn(card);
    if (waiting.length) throw new BoardError("conflict", `${card.ref} ยังถูกบล็อก — รอ ${waiting.join(", ")} เสร็จก่อน`);
    const command = `/pick-task ${card.ref}`;
    const ticket = board.updateTicket(card.ref, { status: "in-progress" }, "owner");
    desk.recordActivity({ project: card.project, text: `สั่ง ${command}` });
    return { ticket, command };
  }

  /** The คิว tab: running sessions, the queue (blocked ones last), PRs waiting for review and Tickets on staging. */
  function queue(): QueueView {
    const queued = board.listTicketsByStatus("queued").map((t) => ({ ...t, waitingOn: waitingOn(t), cannotRun: cannotRun(t.ref) }));
    const working = [...board.listTicketsByStatus("in-progress"), ...board.listTicketsByStatus("in-review")];
    return {
      running: board.listTicketsByStatus("in-progress").filter((t) => !t.quotaStop),
      queued: [...queued.filter((t) => !t.blocked), ...queued.filter((t) => t.blocked)],
      review: board
        .listTicketsByStatus("in-review")
        .filter((t) => !t.quotaStop)
        .map((t) => ({ ...t, next: reviewNext(t), cannotRun: prNeedsFix(t) ? cannotRun(t.ref) : null })),
      staging: board
        .listTicketsByStatus("on-staging")
        .map((t) => ({ ...t, staging: board.getProject(t.project).links.staging })),
      quotaStopped: working.filter((t) => t.quotaStop),
    };
  }

  function waitingOn(card: Ticket): string[] {
    return card.blockedBy.filter((r) => board.getTicket(r).status !== "done");
  }

  /**
   * A repo's `.claude/task-queue.md` with this board as its tracker, for one ระบบ
   * (`not-found` if it does not exist) or with placeholders when none is given.
   */
  function sampleConfig(code?: string | null) {
    if (!code) return taskQueueConfig();
    const project = board.getProject(code);
    return taskQueueConfig({ code: project.code, repoLink: project.links.repo });
  }

  /**
   * An Agent's write on a Ticket that went through: from now on the board knows
   * that Agent holds the Ticket (a message on the Ticket goes to it).
   */
  function holding<A extends unknown[], R>(write: (agentId: string, ref: unknown, ...rest: A) => R) {
    return (agentId: string, ref: unknown, ...rest: A): R => {
      const result = write(agentId, ref, ...rest);
      board.setTicketAgent(requireRef(ref), agentId);
      return result;
    };
  }

  return {
    sampleConfig,
    listCards,
    setCardFields,
    getCard,
    setCardStatus: holding(setCardStatus),
    reportCard: holding(reportCard),
    setCardPr: holding(setCardPr),
    appendCardSection: holding(appendCardSection),
    getCardPr,
    prMerged,
    getCardAttachment,
    attachCardFile: holding(attachCardFile),
    pick,
    requeue,
    queue,
  };
}

const MAX_SECTION_BODY = 4000;

/** What `set_card_fields` may set; `assignee` is the Ticket's `by`. */
const CARD_FIELDS = ["sprint", "uatRelease", "prodRelease", "severity", "type", "assignee"] as const;

function given(value: unknown): boolean {
  return value !== undefined && value !== null && value !== "";
}

/** `source` of the decision todos filed from a write-back. */
const DECISION_SOURCES = [`## ${SECTION.question}`, `## ${SECTION.ownerDecision}`];

/** `## รอเจ้าของตัดสิน`, `รอเจ้าของตัดสิน` → `รอเจ้าของตัดสิน`. */
function sectionHeading(value: unknown): string {
  const h = text(value, "heading", 100).replace(/^#+\s*/, "").trim();
  if (!h) throw new BoardError("invalid", "ต้องระบุ heading เช่น ## คำถาม");
  return h;
}

/** What the next /run-task-queue round does with a Ticket in review. */
function reviewNext(card: Ticket): ReviewNext {
  switch (card.pr?.state) {
    case "DIRTY":
      return "fix-conflict";
    case "CHANGES_REQUESTED":
      return "address-review";
    case "MERGED":
      return "close";
    case "OPEN":
      return "owner-review";
    default:
      return "no-pr";
  }
}

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new BoardError("invalid", `${field} ต้องเป็นข้อความ`);
  if (value.length > max) throw new BoardError("invalid", `${field} ยาวได้ไม่เกิน ${max} ตัวอักษร`);
  return value.trim();
}

/** Standard base64 (a `data:` URL prefix is allowed); the size limit is checked when the image is stored. */
function decodeBase64(value: unknown): Uint8Array {
  if (typeof value !== "string" || value.trim() === "") throw new BoardError("invalid", "ต้องระบุ data (ไฟล์เป็น base64)");
  const b64 = value.trim().replace(/^data:[^,]*;base64,/i, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4 !== 0) {
    throw new BoardError("invalid", "data ต้องเป็น base64");
  }
  // Refuse before decoding: 4 base64 characters carry 3 bytes.
  if ((b64.length / 4) * 3 > MAX_ATTACHMENT_BYTES + 2) throw new BoardError("invalid", TOO_LARGE);
  return new Uint8Array(Buffer.from(b64, "base64"));
}

function requireRef(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") throw new BoardError("invalid", "ต้องระบุ ref ของ Ticket เช่น PAY-GW-6");
  return value.trim().toUpperCase();
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new BoardError("invalid", `${field} ต้องเป็นหนึ่งใน: ${allowed.join(", ")}`);
  }
  return value as T;
}
