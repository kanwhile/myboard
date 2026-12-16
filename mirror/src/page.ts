/**
 * The mirror's only page: every board's open todos, read-only, sized for a phone.
 * No form, button or script — it re-reads itself every minute. Styling follows
 * DESIGN.md (warm paper canvas, white hairline cards, pills); Inter is the
 * board's bundled font, so here it falls back to the system sans.
 */
import type { BoardView } from "./index.ts";
import type { MirrorTodo, TodoType } from "./snapshot.ts";

const TYPE_LABELS: Record<TodoType, { label: string; icon: string }> = {
  secret: { label: "ใส่ key", icon: "🔑" },
  login: { label: "ล็อกอิน / OTP", icon: "🔐" },
  decision: { label: "ตัดสินใจ", icon: "🤔" },
  approve: { label: "อนุมัติ", icon: "✅" },
  manual: { label: "ทำแทน", icon: "🧰" },
};

type Row = MirrorTodo & { machine: string; offline: boolean };

export function renderPage(boards: BoardView[], now: Date): string {
  const rows: Row[] = boards
    .flatMap((b) => b.todos.map((t) => ({ ...t, machine: b.machine, offline: b.offline })))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const blocking = rows.filter((r) => r.blocking);
  const later = rows.filter((r) => !r.blocking);

  return `<!doctype html>
<html lang="th">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="60">
<meta name="robots" content="noindex">
<title>รอคุณ ${rows.length ? `(${rows.length})` : ""} — Dev Command Center</title>
<style>${CSS}</style>
</head>
<body>
<main>
  <header>
    <h1>🙋 รอคุณ</h1>
    <p class="muted">ดูอย่างเดียว — ไปตอบที่บอร์ดในเครื่อง · ${blocking.length} หยุดรอ · ${later.length} รอได้</p>
  </header>
  <section class="boards" aria-label="บอร์ด">
    ${boards.length ? boards.map((b) => boardChip(b, now)).join("") : `<p class="muted">ยังไม่มีบอร์ดส่งข้อมูลมา — เปิดด้วย <code>devboard remote enable</code></p>`}
  </section>
  ${section("Agent หยุดรออยู่", "blocking", blocking, now)}
  ${section("ทำเมื่อสะดวก", "later", later, now)}
  <footer class="muted">หน้านี้รีเฟรชเองทุก 1 นาที · ${esc(formatTime(now))}</footer>
</main>
</body>
</html>`;
}

function boardChip(b: BoardView, now: Date): string {
  const state = b.offline ? `<span class="pill pill-off">ออฟไลน์</span>` : `<span class="pill pill-on">ออนไลน์</span>`;
  return `<div class="board">
    <strong>💻 ${esc(b.machine)}</strong> ${state}
    <div class="muted small">อัปเดตล่าสุด ${esc(ago(b.receivedAt, now))} · ${b.todos.length} todo</div>
  </div>`;
}

function section(title: string, kind: string, rows: Row[], now: Date): string {
  return `<section class="group group-${kind}">
    <h2>${title} <span class="count">${rows.length}</span></h2>
    ${rows.length ? `<ul>${rows.map((r) => item(r, now)).join("")}</ul>` : `<p class="muted empty">ไม่มี</p>`}
  </section>`;
}

function item(r: Row, now: Date): string {
  const type = TYPE_LABELS[r.type];
  const meta = [
    r.project && `<span class="mono">${esc(r.project)}</span>`,
    r.ticket && `<span class="mono">${esc(r.ticket)}</span>`,
    esc(r.agent ?? "คุณ"),
    esc(ago(r.createdAt, now)),
    `💻 ${esc(r.machine)}${r.offline ? " (ออฟไลน์)" : ""}`,
  ].filter(Boolean);
  return `<li class="todo">
    <span class="pill pill-type">${type.icon} ${type.label}</span>
    <div class="title">${esc(r.title)}</div>
    <div class="muted small">${meta.join(" · ")}</div>
  </li>`;
}

function ago(iso: string, now: Date): string {
  const d = Math.max(0, now.getTime() - Date.parse(iso));
  if (d < 60_000) return "เมื่อสักครู่";
  if (d < 3_600_000) return `${Math.floor(d / 60_000)} นาทีที่แล้ว`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)} ชม.ที่แล้ว`;
  return `${Math.floor(d / 86_400_000)} วันที่แล้ว`;
}

function formatTime(d: Date): string {
  return d.toLocaleString("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" });
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

// DESIGN.md tokens: Paper Warmth canvas, Pure White cards with a hairline border and 12px corners,
// ink at alpha for hierarchy, Marigold for "waiting", Sky Tint for the type pill.
const CSS = `
:root{--paper:#f6f5f4;--white:#fff;--ink:rgba(0,0,0,.95);--graphite:#615d59;--stone:#757575;
--hair:rgba(0,0,0,.08);--blue:#0075de;--sky:#e6f3fe;--marigold:#ffb110;--coral:#f64932;
--font:Inter,"NotionInter",-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans Thai",sans-serif}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:400 16px/1.5 var(--font);font-feature-settings:"lnum"}
main{max-width:640px;margin:0 auto;padding:24px 16px 64px}
h1{font-size:22px;line-height:1.27;letter-spacing:-.242px;font-weight:700;margin:0 0 4px}
h2{font-size:16px;font-weight:600;margin:28px 0 8px;display:flex;align-items:center;gap:8px}
.muted{color:var(--graphite)}.small{font-size:14px;line-height:1.43}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--white);border:1px solid var(--hair);border-radius:4px;padding:0 4px}
.boards{display:grid;gap:8px;margin-top:16px}
.board,.todo{background:var(--white);border:1px solid var(--hair);border-radius:12px;padding:12px 16px}
ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.todo .title{font-weight:500;margin:6px 0 2px;overflow-wrap:anywhere}
.group-blocking .todo{border-left:4px solid var(--marigold)}
.pill{display:inline-block;border-radius:9999px;padding:2px 10px;font-size:12px;line-height:1.33;letter-spacing:.12px;font-weight:500}
.pill-type{background:var(--sky);color:var(--blue)}
.pill-on{background:#e3f5e8;color:#1b7a3a}.pill-off{background:#fde6e2;color:var(--coral)}
.count{background:var(--marigold);color:#000;border-radius:9999px;padding:0 8px;font-size:12px}
.group-later .count{background:var(--hair)}
.empty{margin:0}
footer{margin-top:32px;font-size:12px}
`;
