import { expect, test } from "bun:test";
import { decisionReply } from "../public/decision.ts";

/**
 * What the รอคุณ pile sends to `POST /api/requests/:id/resolve` for a decision.
 * `resolve` takes `option` or `answer`, never both, so a picked option is always
 * sent as `option`: the Agent gets the structured choice. A reason then goes to
 * the decision note (เก็บเป็นโน้ต), not into the answer.
 */

const options = [{ label: "ก) ตอบผลเดิม", recommended: true }, { label: "ข) ตอบ 409", recommended: false }];

test("a picked option with a reason still sends the option", () => {
  const reply = decisionReply(options, { choice: "1", reason: "ธนาคารไม่ส่งซ้ำบ่อย" });

  expect(reply.body).toEqual({ option: 1 });
  expect(reply.noteReason).toBe("ธนาคารไม่ส่งซ้ำบ่อย");
  expect(reply.label).toBe("ข) ตอบ 409");
});

test("a picked option alone sends the option and no reason", () => {
  const reply = decisionReply(options, { choice: "0" });

  expect(reply.body).toEqual({ option: 0 });
  expect(reply.noteReason).toBe("");
});

test("a typed answer goes as text, with its reason", () => {
  const reply = decisionReply(options, { choice: "other", other: "ถามธนาคารก่อน", reason: "ยังไม่รู้พฤติกรรมจริง" });

  expect(reply.body).toEqual({ answer: "ถามธนาคารก่อน — เหตุผล: ยังไม่รู้พฤติกรรมจริง" });
  expect(reply.noteReason).toBe("");
  expect(reply.label).toBe("ถามธนาคารก่อน");
});
