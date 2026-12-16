import { NOTE_KINDS } from "../core/note-domain.ts";
import type { ToolDef } from "./mcp.ts";

/**
 * MCP tools for คลังโน้ต (Notes, ADR-0005). Board Core decides what an Agent
 * may see (never `owner-only`) and marks an Agent's note ยังไม่ตรวจ. The
 * schemas reject any extra field (`additionalProperties: false`).
 */

const projectArg = { type: "string", description: "รหัสระบบ เช่น PAY-GW (ไม่บังคับ — ไม่ใส่ = ความรู้ข้ามระบบ)" };

export const NOTE_TOOLS: ToolDef[] = [
  {
    name: "remember",
    group: "คลังโน้ต",
    description:
      "จดความรู้ลงคลังโน้ตเมื่อเจอ gotcha / ได้ข้อตัดสินใจ / เจอแหล่งอ้างอิง — decision การตัดสินใจ (พร้อมเหตุผล), lesson บทเรียน, " +
      "idea ไอเดีย, reference อ้างอิง, general ทั่วไป; body เป็น markdown ห้ามใส่ key / รหัสผ่าน (บอร์ดจะเตือนใน warnings) " +
      "โน้ตใช้ได้ทันทีแต่ติดป้ายยังไม่ตรวจจนเจ้าของตรวจ",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: [...NOTE_KINDS] },
        title: { type: "string", description: "หัวเรื่องสั้น ๆ ที่ค้นเจอง่าย" },
        body: { type: "string", description: "เนื้อหา (markdown): อะไร ทำไม ใช้เมื่อไร" },
        project: projectArg,
        ticket: { type: "string", description: "ref ของ Ticket เช่น PAY-GW-6 (ไม่บังคับ — ระบบตาม Ticket)" },
        tags: { type: "array", items: { type: "string" }, description: "แท็ก เช่น webhook, db" },
      },
      required: ["kind", "title"],
      additionalProperties: false,
    },
    readOnly: false,
    run: (args, { agent, notes }) => {
      const { note, warnings } = notes.addAgentNote(agent.id, args);
      return { id: note.id, warnings };
    },
  },
];
