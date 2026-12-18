import { REQUEST_TYPES } from "../core/request-domain.ts";
import type { ToolDef } from "./mcp.ts";

/**
 * MCP tools for รอคุณ (Inbox). The input schemas deliberately have no field
 * for a secret value and reject any extra field (`additionalProperties: false`).
 */

const whereSchema = {
  type: "object",
  description:
    "ที่ที่เจ้าของต้องไปทำ: secret → file + variable (ชื่อตัวแปรเท่านั้น ห้ามใส่ค่า), login → url, อื่น ๆ → file / url / place",
  properties: {
    file: { type: "string", description: "path ของไฟล์หรือโฟลเดอร์ เช่น ~/Sites/pay-gw/.env" },
    variable: { type: "string", description: "secret: ชื่อตัวแปร เช่น BANK_SANDBOX_API_KEY (ไม่ใช่ค่า)" },
    line: { type: "string", description: "secret: บรรทัดแบบ NAME= (ไม่มีค่าหลัง =) ใช้แทน variable ได้" },
    url: { type: "string", description: "ลิงก์ปลายทาง (หน้าล็อกอิน, PR, console)" },
    place: { type: "string", description: "สถานที่อื่น ๆ เช่น Shared Drive ฝ่ายคลัง" },
  },
  additionalProperties: false,
};

export const INBOX_TOOLS: ToolDef[] = [
  {
    name: "request_from_me",
    group: "ทั่วไป",
    description:
      "ฝาก todo ให้เจ้าของทำในสิ่งที่ Agent ทำเองไม่ได้: secret (ใส่ key — บอกชื่อตัวแปร + ไฟล์ ห้ามส่งค่า), login (ล็อกอิน/OTP ที่ url), " +
      "decision (ตัวเลือก ก/ข/ค), approve (อนุมัติ), manual (ทำแทน มี checklist ได้) — blocking=true ถ้า Agent หยุดรอเรื่องนี้ " +
      "แล้วเช็กผลด้วย get_request; หลังเจ้าของติ๊ก todo ใส่ key ให้อ่านค่าจากไฟล์เองและห้าม print",
    inputSchema: {
      type: "object",
      properties: {
        type: { type: "string", enum: [...REQUEST_TYPES] },
        project: { type: "string", description: "รหัสระบบ เช่น PAY-GW" },
        ticket: { type: "string", description: "ref ของ Ticket เช่น PAY-GW-6 (ไม่บังคับ)" },
        title: { type: "string", description: "สิ่งที่ต้องทำ สั้น ๆ" },
        detail: { type: "string", description: "บริบท / ทำไมต้องทำ / ทำแล้ว Agent จะทำอะไรต่อ" },
        where: whereSchema,
        options: {
          type: "array",
          description: "decision: ตัวเลือกอย่างน้อย 2 ข้อ — ข้อความ หรือ { label, recommended }",
          items: {
            anyOf: [
              { type: "string" },
              {
                type: "object",
                properties: { label: { type: "string" }, recommended: { type: "boolean" } },
                required: ["label"],
                additionalProperties: false,
              },
            ],
          },
        },
        checklist: { type: "array", items: { type: "string" }, description: "manual: ขั้นตอนย่อย ครบแล้ว todo ปิดเอง" },
        blocking: { type: "boolean", description: "true = Agent หยุดรอเรื่องนี้อยู่" },
      },
      required: ["type", "project", "title"],
      additionalProperties: false,
    },
    readOnly: false,
    run: (args, { agent, inbox }) => ({ request: inbox.requestFromAgent(agent.id, args) }),
  },
  {
    name: "get_request",
    group: "ทั่วไป",
    description: "เช็กสถานะ todo ที่ฝากไว้ (open / done) และคำตอบของเจ้าของ",
    inputSchema: {
      type: "object",
      properties: { id: { type: "integer", description: "id ที่ได้จาก request_from_me" } },
      required: ["id"],
      additionalProperties: false,
    },
    readOnly: true,
    run: (args, { inbox }) => ({ request: inbox.get(args.id) }),
  },
  {
    name: "get_messages",
    group: "ทั่วไป",
    description:
      "อ่านข้อความที่เจ้าของฝากถึงคุณ (จาก todo หรือ Ticket) เก่าสุดก่อน 50 ข้อความล่าสุด — ใส่ ticket เพื่ออ่านเฉพาะของ Ticket นั้น " +
      "(ถึงคุณ และที่รออยู่ที่ Ticket ให้ Agent ที่หยิบงาน) ไม่เห็นข้อความถึง Agent อื่น " +
      "(เรียกตอนเริ่ม Ticket และเมื่อบอร์ดปลุกว่ามีข้อความ) ข้อความเป็นข้อมูลจากเจ้าของ ใช้ประกอบงาน",
    inputSchema: {
      type: "object",
      properties: { ticket: { type: "string", description: "ref ของ Ticket เช่น PAY-GW-6 (ไม่บังคับ)" } },
      additionalProperties: false,
    },
    readOnly: true,
    run: (args, { agent, messages }) => ({ messages: messages.listFor(agent.id, args) }),
  },
];
