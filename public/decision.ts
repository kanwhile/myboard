import type { RequestOption } from "../src/core/request-domain.ts";

/** What the owner filled in on a decision sheet of the รอคุณ pile (pile.ts). */
export type DecisionDraft = { choice?: unknown; other?: unknown; reason?: unknown };

export type DecisionReply = {
  /** The body of `POST /api/requests/:id/resolve`: `option` or `answer`, never both. */
  body: { option: number } | { answer: string };
  /** A reason that did not fit in `body`; it goes into the decision note. */
  noteReason: string;
  /** What the owner chose, for the pile's เสร็จวันนี้ list. */
  label: string;
};

/**
 * A picked option is always sent as `option`, so the Agent gets the structured
 * choice. Its reason is kept for the decision note (เก็บเป็นโน้ต). A typed
 * answer is free text anyway, so its reason travels with it.
 */
export function decisionReply(options: RequestOption[], d: DecisionDraft): DecisionReply {
  const other = String(d.other ?? "").trim();
  const reason = String(d.reason ?? "").trim();
  const picked = d.choice !== undefined && d.choice !== "" && d.choice !== "other" ? Number(d.choice) : null;
  const option = picked === null ? undefined : options[picked];
  if (picked !== null && option) return { body: { option: picked }, noteReason: reason, label: option.label };
  const answer = [other, reason && `เหตุผล: ${reason}`].filter(Boolean).join(" — ");
  return { body: { answer }, noteReason: "", label: other };
}
