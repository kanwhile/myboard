import type { Database } from "bun:sqlite";
import { createBoard, type ProjectInput } from "./core/board.ts";
import type { TicketInput, WorkReport } from "./core/tickets.ts";

type SampleProject = ProjectInput & {
  /** How long ago it was last updated. */
  daysAgo: number;
  tickets?: (TicketInput & { work?: WorkReport })[];
};

/** Sample ระบบ for local development (from the board.html mockup). */
const SAMPLE_PROJECTS: SampleProject[] = [
  {
    code: "INV-POS",
    name: "ระบบจัดการคลังสินค้า & POS v2",
    category: "Core Operations",
    phase: "In Development",
    health: "On Track",
    nextFocus: "เชื่อมเครื่องสแกนบาร์โค้ดและตัดสต็อก Real-time",
    stack: ["Next.js", "Go", "PostgreSQL"],
    links: { repo: "github.com/team/inv-pos", staging: "staging-pos.internal" },
    startDate: "2026-11-15",
    targetDate: "2027-01-20",
    daysAgo: 1,
    tickets: [
      { title: "ออกแบบ schema สต็อกหลายคลัง", status: "done", priority: "P1", ac: [{ text: "ERD ผ่านรีวิว", done: true }] },
      { title: "API ตัดสต็อกแบบ real-time", status: "in-review", priority: "P1", by: "claude-code",
        ac: [{ text: "ล็อกแถวกันขายเกิน", done: true }, { text: "test โหลด 200 rps", done: true }],
        work: { branch: "feat/inv-pos-2-stock-api", worktree: ".claude/worktrees/task-2", pr: { number: 41, state: "DIRTY", url: "" } } },
      { title: "เชื่อมเครื่องสแกนบาร์โค้ด", status: "in-progress", priority: "P1", by: "opencode",
        ac: ["อ่าน EAN-13", "รองรับสแกนต่อเนื่อง", "แจ้งเตือนรหัสไม่พบ"],
        work: { branch: "feat/inv-pos-3-scanner", worktree: ".claude/worktrees/task-3", tab: "herdr w2 · task-3",
          model: "sonnet · gun-work", step: "code" } },
      { title: "หน้ารายงานสต็อกต่ำ", status: "queued", priority: "P2", blockedBy: ["INV-POS-2"] },
      { title: "พิมพ์ใบเสร็จผ่าน Bluetooth", status: "queued", priority: "P3" },
      { title: "รองรับโปรโมชันซื้อ 1 แถม 1", status: "draft", priority: "P2" },
    ],
  },
  {
    code: "HR-TIME",
    name: "ระบบลงเวลาและคำนวณ OT อัตโนมัติ",
    category: "Internal HR",
    phase: "Testing / UAT",
    health: "At Risk",
    nextFocus: "ส่งทีม HR ตรวจสูตรคำนวณ OT วันหยุดนักขัตฤกษ์รอบสุดท้าย",
    blocker: "รอฝ่าย HR ยืนยันเคสกะดึกข้ามวัน (ยังไม่ได้ข้อสรุป)",
    stack: ["Vue 3", "Node.js", "MySQL"],
    links: { repo: "github.com/team/hr-time", staging: "uat-hr.internal" },
    startDate: "2026-10-25",
    targetDate: "2026-12-28",
    daysAgo: 5,
  },
  {
    code: "PAY-GW",
    name: "Central Payment Gateway Service",
    category: "Platform / API",
    phase: "In Development",
    health: "Blocked",
    nextFocus: "ทดสอบตัดบัตรและ Webhook Callback บน Sandbox ธนาคาร",
    blocker: "รอ Sandbox API Key จากธนาคารคู่ค้า (ส่งคำขอไป 9 วันแล้ว)",
    stack: ["TypeScript", "NestJS", "Redis"],
    links: { repo: "github.com/team/pay-gw", staging: "dev-pay.internal" },
    startDate: "2026-11-10",
    targetDate: "2027-01-12",
    daysAgo: 9,
    tickets: [
      { title: "โครง service + health check", status: "done", priority: "P1" },
      { title: "ตัดบัตรผ่าน Sandbox ธนาคาร", status: "unclear", priority: "P1", by: "claude-code",
        detail: "รอ Sandbox API Key จากธนาคารคู่ค้า" },
      { title: "Webhook callback + ตรวจลายเซ็น", status: "queued", priority: "P1", blockedBy: ["PAY-GW-2"] },
    ],
  },
  {
    code: "CRM-LINE",
    name: "LINE OA CRM & ระบบสะสมแต้มสมาชิก",
    category: "Customer Facing",
    phase: "Deployed / Live",
    health: "On Track",
    nextFocus: "ติดตามเสถียรภาพหลัง Go-Live สัปดาห์แรก & เก็บ Feedback",
    stack: ["React", "LINE LIFF", "Supabase"],
    links: { repo: "github.com/team/crm-line", staging: "stg-crm.internal", prod: "crm.company.co.th" },
    startDate: "2026-10-01",
    targetDate: "2026-12-10",
    daysAgo: 2,
  },
  {
    code: "BI-DASH",
    name: "Executive Analytics & Revenue Hub",
    category: "Data & BI",
    phase: "Design / Architecture",
    health: "On Track",
    nextFocus: "สรุป Data Warehouse Schema และรอบ Sync ข้อมูลรายชั่วโมง",
    stack: ["Python", "dbt", "ClickHouse"],
    links: { repo: "github.com/team/bi-dash" },
    startDate: "2026-12-05",
    targetDate: "2027-02-15",
    daysAgo: 2,
  },
  {
    code: "DOC-AI",
    name: "ระบบค้นหาคู่มือและเอกสารภายในด้วย AI",
    category: "AI / R&D",
    phase: "Idea / Scoping",
    health: "On Track",
    nextFocus: "ทำ Proof of Concept กับเอกสาร PDF ภาษาไทย 50 ฉบับ",
    stack: ["Python", "FastAPI", "pgvector"],
    startDate: "2026-12-12",
    targetDate: "2027-02-28",
    daysAgo: 4,
  },
];

const DAY_MS = 86_400_000;

/**
 * Add any sample ระบบ that is missing. Existing ones are left untouched.
 * Each sample is created on a board whose clock is set back by `daysAgo`,
 * so its last update looks like real history.
 */
export function seedBoard(db: Database, now = new Date()): string[] {
  const existing = new Set(createBoard(db).listProjects().map((p) => p.code));
  const added: string[] = [];
  for (const { daysAgo, tickets = [], ...input } of SAMPLE_PROJECTS) {
    if (existing.has(input.code)) continue;
    const board = createBoard(db, () => new Date(now.getTime() - daysAgo * DAY_MS));
    board.createProject(input);
    for (const { work, ...ticket } of tickets) {
      const created = board.createTicket(input.code, ticket);
      if (work) board.recordTicketWork(created.ref, work);
    }
    added.push(input.code);
  }
  return added;
}
