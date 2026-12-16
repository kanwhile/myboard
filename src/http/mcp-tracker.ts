import { TICKET_STATUSES } from "../core/domain.ts";
import type { ToolDef } from "./mcp.ts";

/**
 * MCP tools of the `devboard` tracker (the five actions of trackers.md plus
 * pick-task's progress report). Thin: every rule lives in core/tracker.ts.
 */

const refArg = { type: "string", description: "ref ของ Ticket เช่น PAY-GW-6" };

export const TRACKER_TOOLS: ToolDef[] = [
  {
    name: "list_cards",
    group: "tracker",
    description:
      "อ่านคิว: Ticket ตามสถานะ (ทุกระบบ หรือระบบเดียว) — queued เรียง priority แล้วลำดับที่อนุมัติ และข้าม Ticket ที่ยังถูกบล็อก ใบแรกคือใบที่ควรหยิบ",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: [...TICKET_STATUSES] },
        project: { type: "string", description: "รหัสระบบ เช่น INV-POS (ไม่ใส่ = ทุกระบบ)" },
      },
      required: ["status"],
      additionalProperties: false,
    },
    readOnly: true,
    run: (args, { tracker }) => ({ cards: tracker.listCards(args.status, args.project) }),
  },
  {
    name: "get_card",
    group: "tracker",
    description:
      "อ่านการ์ด: รายละเอียด AC Blocked by (พร้อมสถานะของแต่ละใบ) branch worktree PR และ repo / ขั้นถัดไปของระบบ — พอสำหรับสร้าง task.md",
    inputSchema: { type: "object", properties: { ref: refArg }, required: ["ref"], additionalProperties: false },
    readOnly: true,
    run: (args, { tracker }) => tracker.getCard(args.ref),
  },
  {
    name: "set_card_status",
    group: "tracker",
    description:
      "เปลี่ยนสถานะตาม state machine: queued → in-progress (ห้ามถ้ายังถูกบล็อก) → in-review (เปิด PR แล้ว) → done, หรือ in-progress → unclear " +
      "— ทางอื่นถูกปฏิเสธ; token แบบ write-confirm ขอปิดงาน (done) จะได้ confirmation (todo อนุมัติ) และ Ticket ปิดเมื่อเจ้าของอนุมัติ",
    inputSchema: {
      type: "object",
      properties: { ref: refArg, status: { type: "string", enum: [...TICKET_STATUSES] } },
      required: ["ref", "status"],
      additionalProperties: false,
    },
    readOnly: false,
    run: (args, { agent, tracker }) => tracker.setCardStatus(agent.id, args.ref, args.status),
  },
];
