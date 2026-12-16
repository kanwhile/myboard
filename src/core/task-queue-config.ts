/**
 * A repo's `.claude/task-queue.md` with the board as its tracker (`kind: devboard`),
 * as the task-queue skills read it (task-queue-skills `trackers.md` § devboard).
 * Only the two required sections; `/setup-task-queue` fills in the rest.
 * Free of runtime dependencies so the page can bundle it too.
 */

/** Name `devboard connect` gives the board's MCP server in every Agent's config. */
export const MCP_SERVER_NAME = "devboard";

/** The four canonical statuses of the skills; on the board they are Ticket statuses of the same name. */
const QUEUE_STATUSES = ["queued", "in-progress", "in-review", "unclear"] as const;

/** `github.com/owner/name`, `https://github.com/owner/name.git` → `owner/name`; anything else → null. */
export function githubRepo(link: string): string | null {
  const m = link.trim().match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i);
  return m ? `${m[1]}/${m[2]}` : null;
}

export function taskQueueConfig(project?: { code: string; repoLink: string }): string {
  const code = project?.code ?? "<รหัสระบบ เช่น INV-POS>";
  const repo = (project && githubRepo(project.repoLink)) ?? "<owner/name>";
  return [
    "# task-queue",
    "",
    "อ่านโดยสกิล run-task-queue · pick-task · setup-task-queue · รัน /setup-task-queue เพื่อเติมหัวข้ออื่น (verify · setup · branch …) และตรวจว่าเชื่อมบอร์ดได้",
    "",
    "## tracker",
    "kind: devboard",
    `mcp: ${MCP_SERVER_NAME}`,
    `project: ${code}`,
    `repo: ${repo}`,
    "",
    "## สถานะ",
    ...QUEUE_STATUSES.map((s) => `${s}: ${s}`),
    "",
  ].join("\n");
}
