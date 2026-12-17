import type { PublishedChange } from "../src/core/changes.ts";
import { SERVER_MACHINE, type Machine } from "../src/core/machine-domain.ts";
import { ask, pill } from "./kit.ts";
import { api, esc } from "./format.ts";

/**
 * เครื่อง (ADR-0007): the section of the Agents page that lists the other
 * machines registered to take runs and whether each one is connected.
 * Talks only to the REST adapter; changes arrive live (onMachineChange).
 */

export type MachinesContext = {
  render(): void;
  liveRender(): void;
  toast(message: string): void;
  currentViewId(): string;
};

const state = { machines: [] as Machine[], error: "" };
let ctx: MachinesContext;

/** The Agents page lists the machines; a ระบบ page says which of them can run it. */
const shown = () => ctx.currentViewId() === "agents" || ctx.currentViewId() === "project";

async function load(live = false) {
  try {
    state.machines = (await api<{ machines: Machine[] }>("/api/machines")).machines;
    state.error = "";
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err);
  }
  if (!shown()) return;
  if (live) ctx.liveRender();
  else ctx.render();
}

export function initMachines(context: MachinesContext) {
  ctx = context;
  document.body.insertAdjacentHTML("beforeend", TOKEN_DIALOG);
  // However it closes, the token shown once is forgotten.
  tokenDialog().addEventListener("wa-after-hide", (e) => {
    if (e.target === tokenDialog()) document.getElementById("machineTokenBody")!.innerHTML = "";
  });
  document.addEventListener("click", onClick);
  // Connecting and dropping out are pushed; only "n นาทีที่แล้ว" ages by itself.
  setInterval(() => {
    if (!document.hidden && shown()) ctx.liveRender();
  }, 60_000);
  void load();
}

/** Apply a pushed change to what this section shows. */
export function onMachineChange(change: PublishedChange) {
  if (change.type === "machine.changed") {
    const machine = change.data as Machine;
    const i = state.machines.findIndex((m) => m.id === machine.id);
    if (i === -1) state.machines = [...state.machines, machine].sort((a, b) => a.name.localeCompare(b.name));
    else state.machines[i] = machine;
  } else if (change.type === "machine.removed") {
    const { id } = change.data as { id: number };
    state.machines = state.machines.filter((m) => m.id !== id);
  } else return;
  if (shown()) ctx.liveRender();
}

/** After a reconnect: changes may have been missed, refetch. */
export function resyncMachines() {
  void load(true);
}

/* ===== Where a ระบบ can run ===== */

/** A machine "รัน" may go to; `name` is what the run request takes ("server" = the board's own machine). */
export type RunTarget = { name: string; connected: boolean };

/** The server (when the ระบบ has a repo path there) and every เครื่อง that declared the ระบบ. */
export function runTargets(project: { code: string; repoPath: string }): RunTarget[] {
  return [
    ...(project.repoPath ? [{ name: SERVER_MACHINE, connected: true }] : []),
    ...state.machines
      .filter((m) => m.projects.some((p) => p.code === project.code))
      .map((m) => ({ name: m.name, connected: m.connected })),
  ];
}

/** "เครื่อง macbook" / "เครื่อง server" for a run's `machine`. */
export const machineLabel = (name: string) => `เครื่อง ${name}`;

/** The "รันได้ที่" line of a ระบบ: each machine that can run it and whether it is connected. */
export function renderRunTargets(project: { code: string; repoPath: string }): string {
  const targets = runTargets(project);
  if (!targets.length) return "—";
  return targets
    .map((t) =>
      t.name === SERVER_MACHINE
        ? pill("neutral", "server")
        : pill(t.connected ? "success" : "neutral", t.name, { dot: true, title: t.connected ? "ต่ออยู่" : "ไม่ได้ต่อ" }),
    )
    .join(" ");
}

/* ===== Render ===== */

export function renderMachines(): string {
  const rows = state.machines.map(renderMachine).join("");
  return `
    <section class="panel section">
      <div class="section-head">
        <h2 class="section-title">เครื่อง</h2>
        <wa-button size="s" appearance="outlined" data-machine-add>
          <wa-icon slot="start" name="plus"></wa-icon>เพิ่มเครื่อง
        </wa-button>
      </div>
      <p class="muted small">เครื่องอื่นที่รัน <code>devboard runner</code> ต่อเข้ามาที่บอร์ดนี้เพื่อรับการรัน · เครื่อง server (เครื่องที่รันบอร์ดนี้) รันได้เองโดยไม่ต้องเพิ่ม</p>
      ${state.error ? `<wa-callout variant="danger" size="s">${esc(state.error)}</wa-callout>` : ""}
      <div class="machine-list">
        ${rows || '<div class="empty-sm muted">ยังไม่มีเครื่องอื่น</div>'}
      </div>
    </section>`;
}

function renderMachine(m: Machine): string {
  const status = m.connected ? pill("success", "ต่ออยู่", { dot: true }) : pill("neutral", "ไม่ได้ต่อ", { dot: true });
  const seen = m.lastSeenAt
    ? `เห็นล่าสุด <span title="${esc(new Date(m.lastSeenAt).toLocaleString("th-TH"))}">${ago(m.lastSeenAt)}</span>`
    : "ยังไม่เคยต่อ";
  return `
    <div class="feed-item machine-row">
      <span class="av av-plain"><wa-icon name="desktop"></wa-icon></span>
      <div class="feed-body">
        <div><b>${esc(m.name)}</b> ${status}</div>
        <div class="muted small">${seen}${m.runnerVersion ? ` · ตัวรัน ${esc(m.runnerVersion)}` : ""}</div>
        <div class="muted small">${m.projects.length ? `รันระบบ ${m.projects.map((p) => `<b>${esc(p.code)}</b>`).join(", ")} ได้` : "ยังไม่ได้ตั้ง repo ของระบบใด — รัน <code>devboard runner repo add &lt;รหัสระบบ&gt; &lt;path&gt;</code> ที่เครื่องนั้น"}</div>
      </div>
      <wa-button size="s" appearance="outlined" variant="danger" class="push-end" data-machine-remove="${esc(m.name)}">ถอดเครื่อง</wa-button>
    </div>`;
}

function ago(iso: string) {
  const d = Date.now() - Date.parse(iso);
  if (d < 60_000) return "เมื่อกี้";
  if (d < 3_600_000) return `${Math.floor(d / 60_000)} นาทีที่แล้ว`;
  if (d < 86_400_000) return `${Math.floor(d / 3_600_000)} ชม.ที่แล้ว`;
  return `${Math.floor(d / 86_400_000)} วันที่แล้ว`;
}

/* ===== Add / remove ===== */

const TOKEN_DIALOG = `
  <wa-dialog id="machineTokenDialog" label="เพิ่มเครื่องแล้ว" style="--width: 640px">
    <div class="form" id="machineTokenBody"></div>
    <wa-button slot="footer" variant="brand" data-dialog="close">เสร็จ</wa-button>
  </wa-dialog>`;

const tokenDialog = () => document.getElementById("machineTokenDialog") as HTMLElement & { open: boolean };

function snippet(id: string, code: string): string {
  return `<div class="snip"><wa-copy-button class="copy" from="${id}" copy-label="คัดลอก" success-label="คัดลอกแล้ว"></wa-copy-button><pre><code id="${id}">${esc(code)}</code></pre></div>`;
}

async function add() {
  const name = await ask("เพิ่มเครื่อง", {
    confirmLabel: "เพิ่มเครื่อง",
    input: { label: "ชื่อเครื่อง (A-Z, 0-9, จุด, ขีด)", placeholder: "เช่น macbook-air" },
  });
  if (name === null) return;
  try {
    const { machine, token } = await api<{ machine: Machine; token: string }>("/api/machines", { body: { name } });
    document.getElementById("machineTokenBody")!.innerHTML = `
      <wa-callout variant="warning" size="s">token ของเครื่อง <b>${esc(machine.name)}</b> แสดงครั้งนี้ครั้งเดียว — ปิดหน้าต่างนี้แล้วดูอีกไม่ได้ (ถอดเครื่องแล้วเพิ่มใหม่เพื่อออก token ใหม่)</wa-callout>
      <div class="stack-sm">
        <div class="small">รันที่เครื่อง <b>${esc(machine.name)}</b> หลังเปิด SSH tunnel มาที่บอร์ดนี้แล้ว:</div>
        ${snippet("machineSetupCmd", `devboard runner setup --board ${location.origin} --token ${token}\ndevboard runner`)}
      </div>`;
    tokenDialog().open = true;
  } catch (err) {
    ctx.toast(err instanceof Error ? err.message : String(err));
  }
}

async function remove(name: string) {
  const ok = await ask(
    `ถอดเครื่อง ${name}? token ของเครื่องนี้จะใช้ไม่ได้ทันที และตัวรันบนเครื่องนั้นจะต่อบอร์ดไม่ได้อีก — การรันที่ค้างอยู่บนเครื่องนี้จะถูกปิดเป็นล้มเหลว และงานที่ยังไม่ push บนเครื่องนั้นจะไม่ตามมา (รันต่อที่เครื่องอื่นจะเริ่ม session และ worktree ใหม่)`,
    {
      confirmLabel: "ถอดเครื่อง",
      danger: true,
    },
  );
  if (ok === null) return;
  try {
    await api(`/api/machines/${encodeURIComponent(name)}`, { method: "DELETE" });
    ctx.toast(`ถอดเครื่อง ${name} แล้ว`);
  } catch (err) {
    ctx.toast(err instanceof Error ? err.message : String(err));
  }
}

function onClick(e: MouseEvent) {
  const t = (e.target as HTMLElement).closest<HTMLElement>("[data-machine-add],[data-machine-remove]");
  if (!t) return;
  if (t.dataset.machineAdd !== undefined) void add();
  else if (t.dataset.machineRemove) void remove(t.dataset.machineRemove);
}
