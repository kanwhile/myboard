/**
 * รอคุณ (Inbox) vocabulary shared by Board Core and the web page.
 * Keep this file free of runtime dependencies — it is bundled into the browser.
 */

import type { AgentKind } from "./agent-domain.ts";

/**
 * - `secret`   ใส่ key: บอกชื่อตัวแปร + ไฟล์ — the board never takes the value
 * - `login`    ล็อกอิน / OTP ที่ปลายทาง (url)
 * - `decision` ตัดสินใจ: ตัวเลือก ก/ข/ค หรือพิมพ์คำตอบเอง
 * - `approve`  อนุมัติ (หรือขอแก้พร้อมความเห็น)
 * - `manual`   ทำแทน: งานที่ Agent ทำเองไม่ได้ อาจมี checklist ย่อย
 */
export const REQUEST_TYPES = ["secret", "login", "decision", "approve", "manual"] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];

/** `cancelled`: the owner called it off; the Agent reads the reason in `answer`. */
export const REQUEST_STATUSES = ["open", "done", "cancelled"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/** Where the owner goes to do the thing. Never holds a secret value. */
export type RequestWhere = {
  /** File or folder path, e.g. ~/Sites/pay-gw/.env */
  file?: string;
  /** secret only: the variable name, e.g. BANK_SANDBOX_API_KEY */
  variable?: string;
  /** secret only: the line to paste, always `<variable>=` with no value. */
  line?: string;
  /** Link to the destination (login page, PR, console …). */
  url?: string;
  /** Free-text place, e.g. "Shared Drive ฝ่ายคลัง". */
  place?: string;
};

export type RequestOption = { label: string; recommended: boolean };
export type ChecklistItem = { text: string; done: boolean };

/** Todo / Request as returned by the API. */
export type InboxRequest = {
  id: number;
  type: RequestType;
  status: RequestStatus;
  /** ระบบ code, or null for the owner's own todo without a ระบบ. */
  project: string | null;
  /** Ticket ref such as PAY-GW-6, or null. */
  ticket: string | null;
  title: string;
  detail: string;
  where: RequestWhere;
  options: RequestOption[];
  checklist: ChecklistItem[];
  /** True when the Agent has stopped and waits for this. */
  blocking: boolean;
  /** Section the request came from (e.g. "## รอเจ้าของตัดสิน"), or null. */
  source: string | null;
  /** The Agent that asked, or null when the owner added it. */
  agent: { id: string; name: string; kind: AgentKind } | null;
  /** What the owner did / chose; set when status is done. */
  answer: string | null;
  createdAt: string;
  resolvedAt: string | null;
};

/** `source` of the "ทดสอบบน staging" todo the board files when a PR merges (ADR-0008); `agent` is null. */
export const UAT = "uat";

export const REQUEST_TYPE_LABELS: Record<RequestType, { label: string; icon: string; done: string }> = {
  secret: { label: "ใส่ key", icon: "key", done: "กรอกแล้ว (ค่าไม่ผ่านบอร์ด)" },
  login: { label: "ล็อกอิน / OTP", icon: "lock", done: "ทำแล้ว" },
  decision: { label: "ตัดสินใจ", icon: "circle-question", done: "" },
  approve: { label: "อนุมัติ", icon: "circle-check", done: "อนุมัติแล้ว" },
  manual: { label: "ทำแทน", icon: "toolbox", done: "ทำครบแล้ว" },
};

/** Joins the owner's comment to "อนุมัติแล้ว" in an approve answer. */
const COMMENT = " — ความเห็น: ";

export function approvedAnswer(comment: string | null): string {
  return comment ? `${REQUEST_TYPE_LABELS.approve.done}${COMMENT}${comment}` : REQUEST_TYPE_LABELS.approve.done;
}

/**
 * What the owner decided when closing a todo, next to the answer text.
 * `approved`: an approve todo was approved (with or without a comment), not
 * sent back with changes; false for every other kind of close.
 */
export type Verdict = { approved: boolean };
