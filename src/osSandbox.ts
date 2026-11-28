import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export type OsSandboxBackend = "macos-seatbelt" | "linux-bwrap" | "none";

export interface TerminalSandboxSpec {
  backend: OsSandboxBackend;
  command: string;
  args: string[];
  shell: boolean;
}

function escapeSeatbeltString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function resolveRealOrAbs(targetPath: string): string {
  const abs = path.resolve(targetPath);
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

export function detectOsSandboxBackend(platform: NodeJS.Platform = process.platform): OsSandboxBackend {
  if (platform === "darwin" && fs.existsSync("/usr/bin/sandbox-exec")) {
    return "macos-seatbelt";
  }
  if (platform === "linux") {
    const probe = spawnSync("which", ["bwrap"], { encoding: "utf8" });
    if (probe.status === 0 && probe.stdout.trim()) {
      return "linux-bwrap";
    }
  }
  return "none";
}

export function buildSeatbeltTerminalProfile(options: {
  workspaceRoot: string;
  allowNetwork: boolean;
}): string {
  const uniqueWritable = new Set<string>([
    path.resolve(options.workspaceRoot),
    resolveRealOrAbs(options.workspaceRoot)
  ]);

  const lines: string[] = [
    "(version 3)",
    "(allow default)",
    // Keep every descendant in the run's process group. posix_spawn can create
    // sessions internally, bypassing the setsid/setpgid syscalls, so force
    // callers onto fork/exec (ENOSYS) and deny session/group changes there.
    '(deny syscall-unix (with errno ENOSYS) (syscall-number SYS_posix_spawn))',
    '(deny syscall-unix (with errno EPERM) (syscall-number SYS_setsid SYS_setpgid))',
    "(deny file-write*)",
    '(allow file-write* (literal "/dev/null") (literal "/dev/tty"))'
  ];

  for (const writable of uniqueWritable) {
    lines.push(`(allow file-write* (subpath "${escapeSeatbeltString(writable)}"))`);
  }

  if (!options.allowNetwork) {
    lines.push("(deny network*)");
  }

  return `${lines.join("\n")}\n`;
}

/**
 * Builds the spawn command/args to execute a terminal command inside an
 * OS-enforced sandbox (macOS Seatbelt `sandbox-exec` or Linux `bwrap`),
 * confining file writes to `workspaceRoot`.
 */
export function buildTerminalSpawnSpec(
  shellCommand: string,
  options: {
    workspaceRoot: string;
    cwd: string;
    allowNetwork?: boolean;
    requireOsSandbox?: boolean;
    /** Optional platform override for testing backend selection. */
    platform?: NodeJS.Platform;
  }
): TerminalSandboxSpec {
  const mode = (process.env.PILO_TERMINAL_SANDBOX ?? "").trim().toLowerCase();
  const explicitUnsafeOptIn = mode === "unsafe-allow-unsandboxed";
  const requireOsSandbox = options.requireOsSandbox ?? !explicitUnsafeOptIn;
  const allowNetwork =
    options.allowNetwork ?? process.env.PILO_TERMINAL_ALLOW_NETWORK === "1";

  const platform = options.platform ?? process.platform;
  const backend = detectOsSandboxBackend(platform);

  if (backend === "macos-seatbelt") {
    const profile = buildSeatbeltTerminalProfile({
      workspaceRoot: options.workspaceRoot,
      allowNetwork
    });
    return {
      backend,
      command: "/usr/bin/sandbox-exec",
      args: ["-p", profile, "/bin/sh", "-c", shellCommand],
      shell: false
    };
  }

  if (backend === "linux-bwrap") {
    const absWorkspace = path.resolve(options.workspaceRoot);
    const args: string[] = [
      "--ro-bind", "/", "/",
      "--dev", "/dev",
      "--proc", "/proc",
      "--tmpfs", "/tmp",
      "--unshare-pid",
      "--die-with-parent",
      "--bind", absWorkspace, absWorkspace
    ];
    if (!allowNetwork) {
      args.push("--unshare-net");
    }
    args.push("--chdir", path.resolve(options.cwd), "--", "/bin/sh", "-c", shellCommand);
    return {
      backend,
      command: "bwrap",
      args,
      shell: false
    };
  }

  if (requireOsSandbox) {
    throw new Error(
      `OS-level terminal sandbox is required by default but unavailable on platform "${platform}". ` +
        `Install bubblewrap (bwrap) on Linux, or set PILO_TERMINAL_SANDBOX=unsafe-allow-unsandboxed to explicitly opt out.`
    );
  }

  return {
    backend: "none",
    command: shellCommand,
    args: [],
    shell: true
  };
}

/**
 * The macOS profile prevents session/group escape; Linux uses a PID namespace.
 * Kill the owning group immediately, without scanning unrelated processes or
 * depending on environment variables that a child can discard.
 */
export function terminateTerminalProcessTree(rootPid: number | undefined): void {
  if (!rootPid || rootPid <= 1 || rootPid === process.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(rootPid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try { process.kill(-rootPid, "SIGKILL"); } catch { /* Already exited. */ }
  }
  try { process.kill(rootPid, "SIGKILL"); } catch { /* Already exited. */ }
}
