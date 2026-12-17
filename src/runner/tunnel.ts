import type { RunnerConfig } from "./config.ts";

/**
 * The SSH tunnel a ตัวรันประจำเครื่อง keeps open to the board (ADR-0007: the
 * board listens on 127.0.0.1 of the server machine only). The user's own key
 * or agent signs in; nothing is stored here and `BatchMode` means ssh never
 * asks a question, so it works as a service.
 */
export type SshConfig = {
  /** `user@host`, or a Host alias from `~/.ssh/config`. */
  target: string;
  /** The board's port on the server machine. */
  port: number;
};

export function sshOf(config: RunnerConfig): SshConfig | null {
  const ssh = config.ssh as Partial<SshConfig> | undefined;
  return ssh && typeof ssh.target === "string" && typeof ssh.port === "number" ? { target: ssh.target, port: ssh.port } : null;
}

/** No option injection through the target: it is one word that does not start with `-`. */
export function validTarget(target: string): boolean {
  return /^[^\s-]\S*$/.test(target);
}

/** The local port the board URL points at, when that URL is on this machine's loopback. */
export function localPort(board: string): number | null {
  const url = new URL(board);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname)) return null;
  return Number(url.port) || 80;
}

/** `-L` argument: this machine's loopback port → the board's port on the server's loopback. */
export function forwardSpec(board: string, ssh: SshConfig): string {
  return `127.0.0.1:${localPort(board)}:127.0.0.1:${ssh.port}`;
}

export function sshArgs(board: string, ssh: SshConfig): string[] {
  return [
    "-N",
    "-L",
    forwardSpec(board, ssh),
    "-o",
    "BatchMode=yes",
    "-o",
    "ExitOnForwardFailure=yes",
    "-o",
    "ServerAliveInterval=15",
    "-o",
    "ServerAliveCountMax=3",
    "-o",
    "ConnectTimeout=10",
    "--",
    ssh.target,
  ];
}

export type Tunnel = {
  pid: number;
  /** Resolves when ssh ends, with why (its last stderr line, or the exit code). */
  ended: Promise<string>;
  close(): void;
};

/** Start `ssh -N -L …`; null when this machine has no `ssh`. */
export function openTunnel(board: string, ssh: SshConfig): Tunnel | null {
  const bin = Bun.which("ssh");
  if (!bin) return null;
  const proc = Bun.spawn([bin, ...sshArgs(board, ssh)], { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  const stderr = new Response(proc.stderr).text().catch(() => "");
  const ended = proc.exited.then(async (code) => {
    const last = (await stderr).trim().split("\n").at(-1)?.trim();
    return last || `ssh จบด้วย exit ${code}`;
  });
  return {
    pid: proc.pid,
    ended,
    close() {
      if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGTERM");
    },
  };
}
