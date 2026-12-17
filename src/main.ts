/**
 * `devboard` — one binary that is both the board server and its CLI (ADR-0002).
 *
 *   bun start                  = devboard serve (127.0.0.1:4545 or the port in config)
 *   bun run seed               = devboard seed
 *
 * Env: DEVBOARD_DB (SQLite file), DEVBOARD_PORT (port) override the user data folder / config.
 */
import * as cli from "./cli/commands.ts";
import { CliError } from "./cli/common.ts";
import { connect, token } from "./cli/connect.ts";
import { machine } from "./cli/machine.ts";
import { resolvePaths } from "./cli/paths.ts";
import { runner } from "./runner/cli.ts";
import * as runnerCli from "./runner/commands.ts";
import { runnerMachine } from "./runner/service.ts";
import { VERSION } from "./version.ts";

const HELP = `devboard ${VERSION} — Dev Command Center

  devboard status [--json]     เวอร์ชัน พอร์ต URL ที่เก็บข้อมูล service และ Agent ที่เชื่อมอยู่
  devboard start | stop        เปิด / หยุดบอร์ด
  devboard open                เปิดบอร์ดในเบราว์เซอร์
  devboard logs [-f] [-n N]    ดู log
  devboard update [--force] [--file <binary>]
                               อัปเดตจาก GitHub Releases (หรือไฟล์ในเครื่อง) — สำรองฐานข้อมูลก่อน
  devboard uninstall [--purge] ถอน service และ binary (ถามก่อนลบข้อมูล)
  devboard connect <claude-code|opencode|codex|cursor|openbot> [--scope S] [--role R] [--name N] [--yes] [--board <url>]
                               สร้าง token และตั้งค่า MCP ของ Agent บนเครื่องนี้ (สำรอง config เดิมก่อนแก้)
                               --board: บอร์ดอยู่เครื่องอื่น (URL ที่ SSH tunnel มาถึง); ไม่ใส่ = บอร์ดของตัวรันเครื่องนี้ หรือบอร์ดในเครื่อง
  devboard connect --list      Agent ที่ตั้งค่าไว้บนเครื่องนี้
  devboard token create [--kind K] [--name N] [--scope S] [--json] | rotate <id> | revoke <id>   (รับ --board <url> เช่นกัน)
  devboard machine add <ชื่อ> | list | remove <ชื่อ> [--yes]
                               (ที่เครื่อง server) เพิ่ม / ดู / ถอดเครื่องอื่นที่รับการรันได้ — add แสดง token ครั้งเดียว
  devboard runner setup --board <url> --token <token> [--ssh <user@host> [--port <n>]] [--yes]
                               (ที่เครื่องอื่น) ตั้งเครื่องนี้เป็นตัวรันประจำเครื่อง: ลง service ที่ต่อบอร์ดกลางเองทุกครั้งที่เปิดเครื่อง
                               --ssh ให้ตัวรันเปิด SSH tunnel ไปเครื่อง server เอง (--port = พอร์ตของบอร์ดที่ server)
                               บนเครื่องตัวรัน start · stop · status · logs · open · update · uninstall หมายถึงตัวรัน
  devboard runner repo add <รหัสระบบ> <path> | list | remove <รหัสระบบ>
                               บอกว่า repo ของระบบอยู่ที่ไหนบนเครื่องนี้ (path ไม่ถูกส่งไปที่บอร์ด) — แล้วกด "รัน" ให้มาทำที่เครื่องนี้ได้
  devboard runner              รันตัวรันเอง (ที่ service เรียก) — ต่อไม่ได้ก็ลองใหม่เอง
  devboard remote enable <url> [--name <ชื่อเครื่อง>]
                               ส่ง todo ที่เปิดอยู่ไปกระจกอ่านอย่างเดียว (ENROLL_KEY: DEVBOARD_MIRROR_KEY หรือ --key)
  devboard remote disable      หยุดส่งและสั่งลบข้อมูลของบอร์ดนี้ที่กระจก
  devboard remote status       ผลการส่งล่าสุด (ค่าเริ่มต้น: ปิด)
  devboard version
  devboard serve [--seed]      รัน server (ที่ service เรียก)
  devboard seed [--force]      ใส่ระบบตัวอย่าง (ฐานข้อมูลที่มีระบบแล้วต้องใช้ --force)
  devboard setup               ตั้งค่าหลังติดตั้ง (install.sh เรียก)
`;

const [command, ...args] = process.argv.slice(2);

/** On a runner machine (ADR-0007) the everyday commands are about the ตัวรันประจำเครื่อง, not a board. */
const onRunner = () => runnerMachine(resolvePaths()) !== null;

try {
  switch (command) {
    case "serve":
      cli.serve(args);
      break;
    case "seed":
      cli.seed(args);
      break;
    case "setup":
      await cli.setup();
      break;
    case "start":
      await (onRunner() ? runnerCli : cli).start();
      break;
    case "stop":
      await (onRunner() ? runnerCli : cli).stop();
      break;
    case "status":
      await (onRunner() ? runnerCli : cli).status(args);
      break;
    case "open":
      (onRunner() ? runnerCli : cli).open();
      break;
    case "logs":
      await (onRunner() ? runnerCli : cli).logs(args);
      break;
    case "remote":
      await cli.remote(args);
      break;
    case "update":
      await (onRunner() ? runnerCli : cli).update(args);
      break;
    case "uninstall":
      await (onRunner() ? runnerCli : cli).uninstall(args);
      break;
    case "connect":
      await connect(args);
      break;
    case "token":
      await token(args);
      break;
    case "machine":
      await machine(args);
      break;
    case "runner":
      await runner(args);
      break;
    case "version":
    case "--version":
    case "-v":
      console.log(`devboard ${VERSION}`);
      break;
    case undefined:
    case "help":
    case "--help":
    case "-h":
      console.log(HELP);
      break;
    default:
      console.error(`devboard: ไม่รู้จักคำสั่ง "${command}"\n\n${HELP}`);
      process.exit(2);
  }
} catch (err) {
  if (err instanceof CliError) {
    console.error(`devboard: ${err.message}`);
    process.exit(1);
  }
  throw err;
}
