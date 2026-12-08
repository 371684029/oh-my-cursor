import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import type { Writable } from "node:stream";
import { terminateProcess } from "./runner.js";

export interface PtySession {
  mode: "pty";
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  signalInterrupt: () => void;
  kill: () => void;
}

export interface PtyOpenOptions {
  cols?: number;
  rows?: number;
  disablePty?: boolean;
}

export interface PtyHandlers {
  onData: (chunk: string) => void;
  onExit: (exitCode: number) => void;
}

export type PtyOpenResult =
  | { ok: true; session: PtySession }
  | { ok: false; reason: "limit" | "unavailable"; message: string };

const DEFAULT_MAX_SESSIONS = 16;

const PYTHON_PTY_BRIDGE = String.raw`
import fcntl, json, os, pty, select, signal, struct, sys, termios

shell = sys.argv[1]
cols = int(sys.argv[2])
rows = int(sys.argv[3])
master_fd, slave_fd = pty.openpty()

def set_size(r, c):
    try:
        fcntl.ioctl(master_fd, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))
    except OSError:
        pass

def write_all(fd, payload):
    view = memoryview(payload)
    while view:
        written = os.write(fd, view)
        if written <= 0:
            break
        view = view[written:]

set_size(rows, cols)
pid = os.fork()
if pid == 0:
    os.setsid()
    fcntl.ioctl(slave_fd, termios.TIOCSCTTY, 0)
    os.dup2(slave_fd, 0)
    os.dup2(slave_fd, 1)
    os.dup2(slave_fd, 2)
    if slave_fd > 2:
        os.close(slave_fd)
    os.close(master_fd)
    try:
        os.close(3)
    except OSError:
        pass
    os.execvp(shell, [shell, "-i"])
    os._exit(127)

os.close(slave_fd)
stdin_fd = 0
stdout_fd = 1
ctrl_fd = 3
ctrl_buf = b""
stdin_open = True
ctrl_open = True

def forward_term(_signum, _frame):
    for sig in (signal.SIGHUP, signal.SIGTERM):
        try:
            os.killpg(pid, sig)
        except OSError:
            pass

signal.signal(signal.SIGTERM, forward_term)
signal.signal(signal.SIGHUP, forward_term)

try:
    while True:
        fds = [master_fd]
        if stdin_open:
            fds.append(stdin_fd)
        if ctrl_open:
            fds.append(ctrl_fd)
        try:
            ready, _, _ = select.select(fds, [], [], 0.2)
        except (InterruptedError, OSError):
            ready = []

        if master_fd in ready:
            try:
                data = os.read(master_fd, 8192)
                if not data:
                    break
                write_all(stdout_fd, data)
            except OSError:
                break

        if stdin_open and stdin_fd in ready:
            try:
                data = os.read(stdin_fd, 4096)
                if not data:
                    stdin_open = False
                    forward_term(None, None)
                else:
                    write_all(master_fd, data)
            except OSError:
                stdin_open = False

        if ctrl_open and ctrl_fd in ready:
            try:
                chunk = os.read(ctrl_fd, 4096)
                if not chunk:
                    ctrl_open = False
                else:
                    ctrl_buf += chunk
                    while b"\n" in ctrl_buf:
                        line, ctrl_buf = ctrl_buf.split(b"\n", 1)
                        try:
                            msg = json.loads(line.decode("utf-8", "ignore"))
                            if "rows" in msg and "cols" in msg:
                                set_size(int(msg["rows"]), int(msg["cols"]))
                                try:
                                    os.killpg(pid, signal.SIGWINCH)
                                except OSError:
                                    pass
                        except Exception:
                            pass
            except OSError:
                ctrl_open = False

        wpid, status = os.waitpid(pid, os.WNOHANG)
        if wpid == pid:
            while True:
                try:
                    r, _, _ = select.select([master_fd], [], [], 0.05)
                except (InterruptedError, OSError):
                    break
                if not r:
                    break
                try:
                    tail = os.read(master_fd, 8192)
                    if not tail:
                        break
                    write_all(stdout_fd, tail)
                except OSError:
                    break
            code = os.waitstatus_to_exitcode(status) if hasattr(os, "waitstatus_to_exitcode") else ((status >> 8) & 0xff)
            sys.exit(code if code >= 0 else 1)
finally:
    try:
        os.close(master_fd)
    except OSError:
        pass
    try:
        os.killpg(pid, signal.SIGKILL)
    except OSError:
        pass
`;

export function clampTerminalSize(cols?: number, rows?: number): { cols: number; rows: number } {
  const safeCols = typeof cols === "number" && Number.isFinite(cols) ? Math.round(cols) : 100;
  const safeRows = typeof rows === "number" && Number.isFinite(rows) ? Math.round(rows) : 30;
  return {
    cols: Math.min(400, Math.max(20, safeCols)),
    rows: Math.min(120, Math.max(5, safeRows)),
  };
}

function pickShell(): string {
  if (process.platform === "win32") {
    return process.env.COMSPEC || "cmd.exe";
  }
  const candidates = [process.env.SHELL, "/bin/bash", "/usr/bin/bash", "/bin/sh"].filter(
    (item): item is string => typeof item === "string" && item.length > 0,
  );
  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // Try next shell candidate.
    }
  }
  return "/bin/sh";
}

function sanitizePtyEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
    LANG: process.env.LANG || "C.UTF-8",
    LC_ALL: process.env.LC_ALL || process.env.LANG || "C.UTF-8",
  };
  delete env.NO_COLOR;
  delete env.CURSOR_API_KEY;
  delete env.CURSOR_API_KEYS;
  delete env.OH_MY_CURSOR_PROVIDER_KEY;
  return env;
}

let cachedPythonPty: boolean | null = null;

function hasPythonPty(): boolean {
  if (process.platform === "win32") return false;
  if (cachedPythonPty !== null) return cachedPythonPty;
  try {
    execFileSync("python3", ["-c", "import pty, termios, fcntl"], { stdio: "ignore", timeout: 3000 });
    cachedPythonPty = true;
  } catch {
    cachedPythonPty = false;
  }
  return cachedPythonPty;
}

interface NodePtyHandle {
  write: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  kill: (signal?: string) => void;
  onData: (cb: (data: string) => void) => void;
  onExit: (cb: (event: { exitCode: number }) => void) => void;
}

interface NodePtyModule {
  spawn: (
    file: string,
    args: string[],
    options: { name: string; cols: number; rows: number; cwd: string; env: NodeJS.ProcessEnv },
  ) => NodePtyHandle;
}

let cachedNodePty: NodePtyModule | null | undefined;

async function loadNodePty(): Promise<NodePtyModule | null> {
  if (cachedNodePty !== undefined) return cachedNodePty;
  try {
    // Dynamic optional import so node-pty is used automatically when installed.
    const modName = "node-pty";
    const loaded = (await import(modName)) as unknown as Partial<NodePtyModule> & { default?: Partial<NodePtyModule> };
    const api = loaded.spawn ? loaded : loaded.default;
    cachedNodePty = api && typeof api.spawn === "function" ? (api as NodePtyModule) : null;
  } catch {
    cachedNodePty = null;
  }
  return cachedNodePty;
}

export class PtyManager {
  private readonly maxSessions: number;
  private readonly active = new Set<PtySession>();

  constructor(maxSessions = DEFAULT_MAX_SESSIONS) {
    this.maxSessions = maxSessions;
  }

  count(): number {
    return this.active.size;
  }

  async open(cwd: string, options: PtyOpenOptions, handlers: PtyHandlers): Promise<PtyOpenResult> {
    if (options.disablePty || process.env.OH_MY_CURSOR_DISABLE_PTY === "1") {
      return { ok: false, reason: "unavailable", message: "当前环境已禁用交互式 PTY，已切换为流式命令模式" };
    }
    if (this.active.size >= this.maxSessions) {
      return { ok: false, reason: "limit", message: "同时打开的终端数量已达上限" };
    }

    const { cols, rows } = clampTerminalSize(options.cols, options.rows);
    const shell = pickShell();
    const env = sanitizePtyEnv();

    const nodePty = await loadNodePty();
    if (nodePty) {
      try {
        const proc = nodePty.spawn(shell, process.platform === "win32" ? [] : ["-i"], {
          name: "xterm-256color",
          cols,
          rows,
          cwd,
          env,
        });
        let closed = false;
        const session: PtySession = {
          mode: "pty",
          write(data) {
            if (!closed) proc.write(data);
          },
          resize(nextCols, nextRows) {
            if (closed) return;
            const size = clampTerminalSize(nextCols, nextRows);
            try {
              proc.resize(size.cols, size.rows);
            } catch {
              // Ignore resize race on closing PTY.
            }
          },
          signalInterrupt() {
            if (!closed) proc.write("\x03");
          },
          kill: () => {
            if (closed) return;
            closed = true;
            this.active.delete(session);
            try {
              proc.kill();
            } catch {
              // Ignore already-dead PTY.
            }
          },
        };
        this.active.add(session);
        proc.onData((chunk) => {
          if (!closed) handlers.onData(chunk);
        });
        proc.onExit(({ exitCode }) => {
          if (closed) return;
          closed = true;
          this.active.delete(session);
          handlers.onExit(exitCode ?? 0);
        });
        return { ok: true, session };
      } catch {
        // Fall through to POSIX python3 PTY bridge.
      }
    }

    if (!hasPythonPty()) {
      return { ok: false, reason: "unavailable", message: "当前环境不支持交互式 PTY，已切换为流式命令模式" };
    }

    let child: ChildProcess;
    try {
      child = spawn("python3", ["-u", "-c", PYTHON_PTY_BRIDGE, shell, String(cols), String(rows)], {
        cwd,
        env,
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "pipe", "pipe"],
      });
    } catch {
      return { ok: false, reason: "unavailable", message: "无法启动交互式 PTY，已切换为流式命令模式" };
    }

    const ctrlStream = child.stdio[3] as Writable | null | undefined;
    let closed = false;

    const finalize = (code: number): void => {
      if (closed) return;
      closed = true;
      this.active.delete(session);
      handlers.onExit(code);
    };

    const session: PtySession = {
      mode: "pty",
      write(data) {
        if (closed || !child.stdin || child.stdin.destroyed) return;
        try {
          child.stdin.write(data);
        } catch {
          // Ignore write errors on closing stream.
        }
      },
      resize(nextCols, nextRows) {
        if (closed || !ctrlStream || ctrlStream.destroyed) return;
        const size = clampTerminalSize(nextCols, nextRows);
        try {
          ctrlStream.write(`${JSON.stringify(size)}\n`);
        } catch {
          // Ignore resize errors on closing stream.
        }
      },
      signalInterrupt() {
        session.write("\x03");
      },
      kill: () => {
        if (closed) return;
        closed = true;
        this.active.delete(session);
        try {
          child.stdin?.end();
        } catch {
          // Ignore
        }
        try {
          ctrlStream?.end();
        } catch {
          // Ignore
        }
        terminateProcess(child, 1500);
      },
    };

    this.active.add(session);
    child.stdout?.on("data", (chunk: Buffer) => {
      if (!closed) handlers.onData(chunk.toString("utf8"));
    });
    child.stderr?.on("data", () => {
      // Suppress bridge diagnostic noise; shell stderr is routed through PTY master_fd -> stdout.
    });
    child.on("error", () => finalize(1));
    child.on("close", (code) => finalize(code ?? 0));

    return { ok: true, session };
  }

  closeAll(): void {
    for (const session of [...this.active]) {
      session.kill();
    }
    this.active.clear();
  }
}
