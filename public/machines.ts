import type { PublishedChange } from "../src/core/changes.ts";
import { SERVER_MACHINE, type Machine, type RunTarget } from "../src/core/machine-domain.ts";
import { ask, meaningPill, pill } from "./kit.ts";
import { ago, api, errorText, esc, snippet } from "./format.ts";

/**
 * เครื่อง (ADR-0007): the sub-tab of the Agents menu that lists the other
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

/** The เครื่อง sub-tab of Agents lists the machines; a ระบบ page says which of them can run it. */
const shown = () => ctx.currentViewId() === "agents/machines" || ctx.currentViewId() === "project";

async function load(live = false) {
  try {
    state.machines = (await api<{ machines: Machine[] }>("/api/machines")).machines;
    state.error = "";
  } catch (err) {
    state.error = errorText(err);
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

/** For display on a ระบบ page; where one Ticket's run goes is the board's answer (`GET /api/tickets/:ref/run`). */
function runTargets(project: { code: string; repoPath: string }): RunTarget[] {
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

/** How many machines are registered and how many are connected now (the sub-tab's heading). */
export function machineCounts(): { total: number; connected: number } {
  return { total: state.machines.length, connected: state.machines.filter((m) => m.connected).length };
}

/** Sub-tab เครื่อง of Agents: one card per machine, like the Agent cards. */
export function renderMachines(): string {
  // The add tile is a raw <button>: a dashed card in the grid (icon, title, hint); wa-button is a pill.
  return `
    ${state.error ? `<wa-callout variant="danger" size="s">${esc(state.error)}</wa-callout>` : ""}
    <div class="agent-grid">
      ${state.machines.map(renderMachine).join("")}
      <button type="button" class="connect-tile" data-machine-add>
        <wa-icon name="plus"></wa-icon>
        <b>เพิ่มเครื่อง</b>
        <span class="hint">ออก token ให้เครื่องที่รัน <code class="mono">devboard runner</code></span>
      </button>
    </div>`;
}

function renderMachine(m: Machine): string {
  const status = m.connected ? meaningPill("working", "ต่ออยู่", { dot: true }) : meaningPill("idle", "ไม่ได้ต่อ", { dot: true });
  const seen = m.lastSeenAt
    ? `เห็นล่าสุด <span title="${esc(new Date(m.lastSeenAt).toLocaleString("th-TH"))}">${ago(m.lastSeenAt)}</span>`
    : "ยังไม่เคยต่อ";
  return `
    <article class="agent-card machine-card${m.connected ? " is-working" : " is-offline"}">
      <div class="agent-head">
        <span class="machine-icon" aria-hidden="true"><wa-icon name="desktop"></wa-icon></span>
        <div class="agent-name">
          <h3>${esc(m.name)}</h3>
          <div class="hint">${seen}${m.runnerVersion ? ` · ตัวรัน ${esc(m.runnerVersion)}` : ""}</div>
        </div>
        ${status}
      </div>
      <div class="agent-now">
        <span class="hint">ระบบที่รันได้</span>
        ${
          m.projects.length
            ? `<div class="row">${m.projects.map((p) => `<span class="mono code-chip">${esc(p.code)}</span>`).join("")}</div>`
            : '<span class="muted">ยังไม่ได้ตั้ง repo ของระบบใด — รัน <code class="mono">devboard runner repo add &lt;รหัสระบบ&gt; &lt;path&gt;</code> ที่เครื่องนั้น</span>'
        }
      </div>
      <div class="agent-actions">
        <wa-button size="s" appearance="plain" variant="danger" class="push-end" data-machine-remove="${esc(m.name)}">ถอดเครื่อง</wa-button>
      </div>
    </article>`;
}

/* ===== Add / remove ===== */

const TOKEN_DIALOG = `
  <wa-dialog id="machineTokenDialog" label="เพิ่มเครื่องแล้ว" style="--width: 640px">
    <div class="form" id="machineTokenBody"></div>
    <wa-button slot="footer" variant="brand" data-dialog="close">เสร็จ</wa-button>
  </wa-dialog>`;

const tokenDialog = () => document.getElementById("machineTokenDialog") as HTMLElement & { open: boolean };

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
        ${snippet(`devboard runner setup --board ${location.origin} --token ${token}\ndevboard runner`)}
      </div>`;
    tokenDialog().open = true;
  } catch (err) {
    ctx.toast(errorText(err));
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
    ctx.toast(errorText(err));
  }
}

function onClick(e: MouseEvent) {
  const t = (e.target as HTMLElement).closest<HTMLElement>("[data-machine-add],[data-machine-remove]");
  if (!t) return;
  if (t.dataset.machineAdd !== undefined) void add();
  else if (t.dataset.machineRemove) void remove(t.dataset.machineRemove);
}
