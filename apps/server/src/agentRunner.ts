import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import readline from "node:readline";
import {
  messages,
  type AgentEvent,
  type ChatBlock,
  type LogLine,
  type SessionState,
} from "@oh-my-cursor/protocol";
import { probeCli } from "./cliProbe.js";
import { parseCliLine } from "./parseCliStream.js";
import { clearLock, liveLock, pidAlive, signalPid, writeLock } from "./procLock.js";
import { buildAgentArgs, wrapPrompt } from "./prompt.js";
import { redact } from "./redact.js";
import { RuntimeStore } from "./store.js";

export type RunnerEnv = NodeJS.ProcessEnv;

type RunnerEvents = {
  event: (sessionId: string, event: AgentEvent) => void;
  log: (sessionId: string, line: LogLine) => void;
  snapshot: (sessionId: string, session: SessionState) => void;
};

export class AgentRunner extends EventEmitter {
  private child: ChildProcess | null = null;
  private activeSessionId: string | null = null;
  private stopping = false;
  private killTimer: NodeJS.Timeout | null = null;
  private resultFailed = false;

  constructor(
    private readonly store: RuntimeStore,
    private readonly env: RunnerEnv,
  ) {
    super();
  }

  override on<K extends keyof RunnerEvents>(event: K, listener: RunnerEvents[K]): this {
    return super.on(event, listener);
  }

  override emit<K extends keyof RunnerEvents>(event: K, ...args: Parameters<RunnerEvents[K]>): boolean {
    return super.emit(event, ...args);
  }

  isBusy(): boolean {
    if (this.child !== null && this.child.exitCode === null) return true;
    return liveLock(this.store.home) !== null;
  }

  bin(): string {
    const config = this.store.readConfig();
    return this.env.CURSOR_CLI_BIN || config.cursorBin || "agent";
  }

  secret(): string {
    return this.env.CURSOR_API_KEY ?? "";
  }

  async health() {
    const config = this.store.readConfig();
    const cli = await probeCli(this.bin());
    return {
      keyConfigured: Boolean(this.secret()),
      cliOk: cli.ok,
      cliVersion: cli.version,
      workspaceOk: false,
      workspaceRoot: config.workspaceRoot,
      busy: this.isBusy(),
    };
  }

  start(session: SessionState, userText: string): void {
    const prompt = wrapPrompt(userText);
    const args = buildAgentArgs(prompt, session.model);
    const childEnv = { ...this.env };
    let child: ChildProcess;
    try {
      child = spawn(this.bin(), args, {
        cwd: session.cwd,
        env: childEnv,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      this.fail(session, messages.spawnFailed, "SPAWN_FAILED", 1);
      return;
    }
    this.child = child;
    this.activeSessionId = session.id;
    this.stopping = false;
    this.resultFailed = false;
    if (child.pid) writeLock(this.store.home, { pid: child.pid, sessionId: session.id });
    session.status = "running";
    session.prompt = userText;
    session.title = titleFrom(userText);
    session.blocks.push({ kind: "user", text: userText });
    this.persist(session);
    this.push(session, { type: "session.started", sessionId: session.id, cwd: session.cwd });
    this.writeLog(session.id, "system", "开始启动", { bin: this.bin(), model: session.model });

    child.on("error", () => {
      if (child.pid) clearLock(this.store.home, child.pid);
      if (this.child !== child) return;
      this.child = null;
      this.activeSessionId = null;
      this.fail(session, messages.spawnFailed, "SPAWN_FAILED", 1);
    });

    let stdoutClosed = !child.stdout;
    let exitInfo: { code: number | null; signal: NodeJS.Signals | null } | null = null;
    const finish = () => {
      if (!stdoutClosed || !exitInfo || this.child !== child) return;
      if (this.killTimer) clearTimeout(this.killTimer);
      this.killTimer = null;
      if (child.pid) clearLock(this.store.home, child.pid);
      this.child = null;
      this.activeSessionId = null;
      const { code, signal } = exitInfo;
      const exitCode = code ?? (signal ? 1 : 0);
      if (session.status !== "running") return;
      if (this.stopping) {
        session.status = "stopped";
        this.writeLog(session.id, "system", "已停止", { exitCode, signal });
      } else if (exitCode !== 0 || this.resultFailed) {
        session.status = "error";
        session.blocks.push({ kind: "error", text: messages.spawnFailed });
        this.writeLog(session.id, "error", "进程退出", { exitCode, signal });
        this.persist(session);
        this.push(session, { type: "session.error", message: messages.spawnFailed, code: "EXIT" });
      } else {
        session.status = "finished";
      }
      session.exitCode = exitCode;
      this.persist(session);
      this.push(session, { type: "session.finished", exitCode });
    };

    if (child.stdout) {
      const lines = readline.createInterface({ input: child.stdout });
      lines.on("line", (line) => this.consume(session, line));
      child.stdout.on("end", () => {
        stdoutClosed = true;
        finish();
      });
    }
    if (child.stderr) {
      child.stderr.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8").trim();
        if (!text) return;
        this.writeLog(session.id, "error", "标准错误", { stderr: redact(text, this.secret()) });
      });
    }
    child.on("exit", (code, signal) => {
      exitInfo = { code, signal };
      finish();
    });
  }

  stop(sessionId: string): boolean {
    if (this.child && this.activeSessionId === sessionId && this.child.exitCode === null) {
      this.stopping = true;
      signalGroup(this.child, "SIGTERM");
      const child = this.child;
      this.killTimer = setTimeout(() => {
        if (this.child === child && child.exitCode === null) signalGroup(child, "SIGKILL");
      }, 3000);
      return true;
    }
    const lock = liveLock(this.store.home);
    if (!lock || lock.sessionId !== sessionId) return false;
    signalPid(lock.pid, "SIGTERM");
    const pid = lock.pid;
    setTimeout(() => {
      if (pidAlive(pid)) signalPid(pid, "SIGKILL");
    }, 3000);
    return true;
  }

  dispose(): void {
    if (this.child) {
      this.stopping = true;
      signalGroup(this.child, "SIGKILL");
    }
  }

  private consume(session: SessionState, line: string): void {
    const parsed = parseCliLine(line);
    if (parsed.cliSessionId) session.cliSessionId = parsed.cliSessionId;
    if (parsed.cliModel) session.cliModel = parsed.cliModel;
    if (parsed.resultFailed) this.resultFailed = true;
    if (parsed.log) {
      const safeRaw = redact(parsed.log.raw, this.secret());
      this.writeLog(session.id, parsed.log.kind, redact(parsed.log.summary, this.secret()), safeRaw);
    }
    for (const event of parsed.events) {
      this.apply(session, redact(event, this.secret()));
    }
  }

  private apply(session: SessionState, event: AgentEvent): void {
    if (event.type === "assistant.delta") {
      const last = session.blocks[session.blocks.length - 1];
      if (last?.kind === "assistant") last.text += event.text;
      else session.blocks.push({ kind: "assistant", text: event.text });
    } else if (event.type === "tool.started") {
      session.blocks.push({
        kind: "tool",
        id: event.toolCallId,
        name: event.name,
        status: "running",
        output: "",
      });
    } else if (event.type === "tool.output") {
      const tool = findTool(session.blocks, event.toolCallId);
      if (tool) tool.output += event.chunk;
    } else if (event.type === "tool.finished") {
      const tool = findTool(session.blocks, event.toolCallId);
      if (tool) tool.status = "finished";
    } else if (event.type === "file.changed") {
      session.blocks.push({ kind: "file", path: event.path, op: event.op });
    } else if (event.type === "session.error") {
      session.blocks.push({ kind: "error", text: event.message });
      session.status = "error";
    }
    this.persist(session);
    this.push(session, event);
  }

  private fail(session: SessionState, message: string, code: string, exitCode: number): void {
    if (session.status !== "running" && session.status !== "idle") return;
    session.status = "error";
    session.exitCode = exitCode;
    session.blocks.push({ kind: "error", text: message });
    this.persist(session);
    this.push(session, { type: "session.error", message, code });
    this.push(session, { type: "session.finished", exitCode });
    this.writeLog(session.id, "error", message, { code });
  }

  private persist(session: SessionState): void {
    this.store.saveSession(session);
    this.emit("snapshot", session.id, session);
  }

  private push(session: SessionState, event: AgentEvent): void {
    this.emit("event", session.id, event);
  }

  private writeLog(id: string, kind: LogLine["kind"], summary: string, raw: unknown): void {
    const line = this.store.appendLog(id, {
      time: new Date().toISOString(),
      kind,
      summary,
      raw,
    });
    this.emit("log", id, line);
  }
}

function findTool(blocks: ChatBlock[], id: string): Extract<ChatBlock, { kind: "tool" }> | undefined {
  return blocks.find((block): block is Extract<ChatBlock, { kind: "tool" }> => block.kind === "tool" && block.id === id);
}

function titleFrom(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 20 ? `${flat.slice(0, 20)}…` : flat || "新对话";
}

function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (!child.pid) return;
  signalPid(child.pid, signal);
}

export function publicConfig(config: { workspaceRoot: string; model: string; cursorBin: string }) {
  return {
    workspaceRoot: config.workspaceRoot,
    model: config.model,
    cursorBin: config.cursorBin,
    approval: "force" as const,
  };
}
