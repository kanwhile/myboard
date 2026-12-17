import { parseArgs } from "node:util";
import type { Machine } from "../core/machine-domain.ts";
import { HOSTNAME } from "../server.ts";
import { CliError } from "./commands.ts";
import { readConfig } from "./config.ts";
import { resolvePaths } from "./paths.ts";

/**
 * `devboard machine add <name> | list | remove <name> [--yes]` — run on the server
 * machine; talks to the running board on loopback so open pages update (ADR-0007).
 */

const USAGE = "ใช้: devboard machine add <ชื่อ> [--json] | list [--json] | remove <ชื่อ> [--yes]";

export async function machine(args: string[]) {
  const [sub, ...rest] = args;
  let parsed: { values: { json?: boolean; yes?: boolean }; positionals: string[] };
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, options: { json: { type: "boolean" }, yes: { type: "boolean" } } });
  } catch (err) {
    throw new CliError(`${err instanceof Error ? err.message : err}\n${USAGE}`);
  }
  const { values, positionals } = parsed;
  if (!sub || !["add", "list", "remove"].includes(sub)) throw new CliError(USAGE);

  const paths = resolvePaths();
  const { port } = readConfig(paths);
  if (!port) {
    throw new CliError(`ยังไม่ได้ติดตั้งบอร์ดบนเครื่องนี้ (ไม่พบ ${paths.configFile}) — คำสั่ง machine ใช้ที่เครื่อง server; รัน install.sh ก่อน`);
  }
  const base = `http://${HOSTNAME}:${port}`;

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(base + path, {
        method,
        headers: body === undefined ? undefined : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      throw new CliError("บอร์ดไม่ได้รันอยู่ — รัน `devboard start` ก่อน");
    }
    if (res.status === 204) return undefined as T;
    const data = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) throw new CliError(data?.error?.message ?? `HTTP ${res.status}`);
    return data as T;
  }

  const name = positionals[0];
  switch (sub) {
    case "add": {
      if (!name) throw new CliError(USAGE);
      const added = await call<{ machine: Machine; token: string }>("POST", "/api/machines", { name });
      if (values.json) return console.log(JSON.stringify(added, null, 2));
      console.log(
        [
          `เพิ่มเครื่อง ${added.machine.name} แล้ว — token แสดงครั้งนี้ครั้งเดียว`,
          added.token,
          "",
          `ที่เครื่อง ${added.machine.name} รัน (แทน <user@host> ด้วยชื่อที่ ssh เข้าเครื่องนี้ได้ — ตัวรันเปิด SSH tunnel มาที่พอร์ต ${port} เองและขึ้นเองทุกครั้งที่เปิดเครื่อง):`,
          `  devboard runner setup --board ${base} --token ${added.token} --ssh <user@host>`,
        ].join("\n"),
      );
      return;
    }
    case "list": {
      const listed = await call<{ machines: Machine[] }>("GET", "/api/machines");
      if (values.json) return console.log(JSON.stringify(listed, null, 2));
      if (!listed.machines.length) return console.log("ยังไม่มีเครื่องอื่น — devboard machine add <ชื่อ>");
      const width = Math.max(...listed.machines.map((m) => m.name.length));
      for (const m of listed.machines) {
        const state = m.connected ? "ต่ออยู่" : "ไม่ได้ต่อ";
        const seen = m.lastSeenAt ? `เห็นล่าสุด ${m.lastSeenAt}` : "ยังไม่เคยต่อ";
        console.log(`${m.name.padEnd(width)}  ${state.padEnd(9)}  ${seen}${m.runnerVersion ? `  ตัวรัน ${m.runnerVersion}` : ""}`);
      }
      return;
    }
    case "remove": {
      if (!name) throw new CliError(USAGE);
      // Runs still open there end as failed, and what was not pushed from that machine is gone for the board: ask first.
      const { runs } = await call<{ runs: { ref: string }[] }>("GET", `/api/machines/${encodeURIComponent(name)}/runs`);
      if (runs.length && !values.yes) {
        const notice = [
          `เครื่อง ${name} ยังมีการรันค้างอยู่: ${runs.map((r) => r.ref).join(", ")}`,
          "ถ้าถอด การรันเหล่านี้จะถูกปิดเป็นล้มเหลว และงานที่ยังไม่ push บนเครื่องนั้นจะไม่ตามมา (รันต่อที่เครื่องอื่นจะเริ่ม session และ worktree ใหม่)",
        ].join("\n");
        const answer = process.stdin.isTTY ? (prompt(`${notice}\nถอดเครื่อง ${name} ไหม? [y/N]`) ?? "") : "";
        if (!/^y(es)?$/i.test(answer.trim())) {
          throw new CliError(`${notice}\nยังไม่ได้ถอด — ถ้าตั้งใจ รันคำสั่งเดิมอีกครั้งพร้อม --yes`);
        }
      }
      await call("DELETE", `/api/machines/${encodeURIComponent(name)}`);
      console.log(
        `ถอดเครื่อง ${name} แล้ว — token ของเครื่องนั้นใช้ไม่ได้อีก\nการรันที่ค้างอยู่บนเครื่องนั้น (ถ้ามี) ถูกปิดเป็นล้มเหลว งานที่ยังไม่ push บนเครื่องนั้นไม่ตามมา: รันต่อที่เครื่องอื่นจะเริ่ม session และ worktree ใหม่`,
      );
      return;
    }
  }
}
