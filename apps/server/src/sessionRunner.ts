import {
  addUsage,
  emptyUsage,
  lastTurn,
  streamJsonCliAdapter,
  type AgentEvent,
  type ChatMode,
  type LogEntry,
  type SessionResponse,
} from "@oh-my-cursor/protocol";
import { PROVIDER_ENV_KEY } from "./grokConfig.js";
import { hintOf, isAuthFailure, type KeyPool, type PoolKey } from "./keys.js";
import type { planStore } from "./plans.js";
import type { providerStore } from "./provider.js";
import { redact } from "./redact.js";
import { resolveCommand, startProcess, terminateProcess, type SpawnFn, type SpawnRecord } from "./runner.js";
import type { configStore, logStore, sessionStore } from "./store.js";

interface Attempt {
  id: number;
  sessionId: string;
  child: ReturnType<SpawnFn>;
  stopped: boolean;
  spawnFailed: boolean;
  sawOutput: boolean;
  failureText: string;
  keyId: string;
  planId?: string;
}

export interface SessionRunnerDeps {
  configs: ReturnType<typeof configStore>;
  sessions: ReturnType<typeof sessionStore>;
  logs: ReturnType<typeof logStore>;
  pool: KeyPool;
  providers: ReturnType<typeof providerStore>;
  plans: ReturnType<typeof planStore>;
  spawns: SpawnRecord[];
  spawnImpl?: SpawnFn;
  secrets: () => string[];
  stamp: (entry: Omit<LogEntry, "time">) => LogEntry;
  broadcast: (sessionId: string, payload: unknown) => void;
}

export class SessionRunner {
  private readonly runs = new Map<string, Attempt>();
  private attemptSeq = 0;

  constructor(private readonly deps: SessionRunnerDeps) {}

  has(sessionId: string): boolean {
    return this.runs.has(sessionId);
  }

  runningIds(): string[] {
    return [...this.runs.keys()];
  }

  runKeys(): PoolKey[] {
    const keys = this.deps.pool.order();
    if (keys.length > 0) return keys;
    const stored = this.deps.providers.read();
    if (this.deps.providers.isRunnable(stored)) {
      return [{ id: "provider-local", secret: stored.secret, source: "local" }];
    }
    return [];
  }

  save(session: SessionResponse, options: { immediate?: boolean } = {}): void {
    this.deps.sessions.write(session, options);
  }

  pushEvent(
    session: SessionResponse,
    event: AgentEvent,
    log?: Omit<LogEntry, "time">,
    options: { immediate?: boolean } = {},
  ): void {
    const safe = redact(event, this.deps.secrets());
    if (safe.type === "assistant.delta") {
      const last = session.blocks[session.blocks.length - 1];
      if (last?.kind === "event" && last.event.type === "assistant.delta") {
        last.event = { type: "assistant.delta", text: last.event.text + safe.text };
      } else {
        session.blocks.push({ kind: "event", event: safe });
      }
    } else {
      session.blocks.push({ kind: "event", event: safe });
    }
    if (event.type === "session.error") session.status = "error";
    if (event.type === "session.finished") {
      session.exitCode = event.exitCode;
      if (session.status !== "error") session.status = event.exitCode === 0 ? "done" : "error";
    }
    const immediate = options.immediate ?? event.type !== "assistant.delta";
    this.save(session, { immediate });
    if (log) this.deps.logs.append(session.id, this.deps.stamp(log));
    this.deps.broadcast(session.id, { type: "event", event: safe });
  }

  stop(sessionId: string): boolean {
    const attempt = this.runs.get(sessionId);
    if (!attempt) return false;
    this.deps.logs.append(sessionId, this.deps.stamp({ kind: "system", summary: "已停止", raw: {} }));
    attempt.stopped = true;
    terminateProcess(attempt.child);
    return true;
  }

  closeAll(): void {
    for (const attempt of this.runs.values()) {
      attempt.stopped = true;
      terminateProcess(attempt.child);
    }
    this.runs.clear();
  }

  private childEnv(key: PoolKey): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...process.env };
    if (key.id === "provider-local") {
      env[PROVIDER_ENV_KEY] = key.secret;
      delete env.CURSOR_API_KEY;
      delete env.CURSOR_API_KEYS;
    } else {
      env.CURSOR_API_KEY = key.secret;
      delete env.CURSOR_API_KEYS;
    }
    return env;
  }

  beginRun(
    session: SessionResponse,
    text: string,
    resumeId: string | undefined,
    keys: PoolKey[],
    offset: number,
    mode: ChatMode,
    planId?: string,
  ): void {
    const key = keys[offset];
    if (!key) {
      this.runs.delete(session.id);
      if (planId) this.deps.plans.mark(planId, "draft");
      this.finish(session.id, 1, "密钥不可用");
      return;
    }
    const config = this.deps.configs.read();
    const command = resolveCommand(config.cursorBin);
    const args = streamJsonCliAdapter.buildArgs({
      prefix: command.prefix,
      prompt: text,
      model: config.model,
      resumeId,
      mode,
    });
    const env = this.childEnv(key);
    const attempt: Attempt = {
      id: ++this.attemptSeq,
      sessionId: session.id,
      child: undefined as unknown as Attempt["child"],
      stopped: false,
      spawnFailed: false,
      sawOutput: false,
      failureText: "",
      keyId: key.id,
      planId,
    };
    this.runs.set(session.id, attempt);
    this.deps.spawns.push({
      cmd: command.cmd,
      args,
      cwd: session.cwd,
      envHasKey: Boolean(env.CURSOR_API_KEY || env[PROVIDER_ENV_KEY]),
      keyHint: hintOf(key.secret),
      envHasPool: Boolean(env.CURSOR_API_KEYS),
    });
    try {
      attempt.child = startProcess({
        cmd: command.cmd,
        args,
        cwd: session.cwd,
        env,
        spawnImpl: this.deps.spawnImpl,
        onLine: (line) => this.onCliLine(session.id, line),
        onStderr: (stderr) => {
          const liveRun = this.runs.get(session.id);
          if (liveRun?.id === attempt.id) liveRun.failureText += `\n${stderr}`;
          const live = this.deps.sessions.read(session.id);
          if (!live) return;
          this.deps.logs.append(live.id, this.deps.stamp({ kind: "error", summary: "标准错误", raw: { text: stderr } }));
        },
        onError: () => {
          const liveRun = this.runs.get(session.id);
          if (liveRun?.id === attempt.id) liveRun.spawnFailed = true;
          const live = this.deps.sessions.read(session.id);
          if (!live) return;
          this.pushEvent(live, { type: "session.error", message: "启动失败", code: "spawn" }, {
            kind: "error",
            summary: "启动失败",
            raw: {},
          });
        },
        onClose: (code) => this.settle(attempt.id, session.id, text, resumeId, keys, offset, code, mode, planId),
      });
    } catch {
      attempt.spawnFailed = true;
      this.runs.delete(session.id);
      if (planId) this.deps.plans.mark(planId, "draft");
      this.finish(session.id, 1, "启动失败", "spawn");
    }
  }

  private syncPlan(
    session: SessionResponse,
    code: number,
    mode: ChatMode,
    planId: string | undefined,
    stopped: boolean,
    spawnFailed: boolean,
  ): void {
    const ok = code === 0 && !stopped && !spawnFailed;
    if (planId) {
      this.deps.plans.mark(planId, ok ? "done" : "draft");
      return;
    }
    if (mode !== "plan" || !ok) return;
    const turn = lastTurn(session.blocks);
    const body = redact(turn.body, this.deps.secrets()).trim();
    if (!body) return;
    const created = this.deps.plans.create({
      sessionId: session.id,
      prompt: redact(turn.prompt, this.deps.secrets()),
      body,
    });
    this.pushEvent(session, { type: "plan.created", planId: created.id }, undefined, { immediate: true });
  }

  private finish(sessionId: string, code: number, message: string, errorCode = "exit"): void {
    const live = this.deps.sessions.read(sessionId);
    if (!live) return;
    if (live.status !== "error") {
      this.pushEvent(live, { type: "session.error", message, code: errorCode }, {
        kind: "error",
        summary: message,
        raw: {},
      });
    }
    const again = this.deps.sessions.read(sessionId) ?? live;
    this.pushEvent(again, { type: "session.finished", exitCode: code }, {
      kind: "result",
      summary: "进程退出",
      raw: { exitCode: code },
    });
  }

  private onCliLine(sessionId: string, line: string): void {
    const session = this.deps.sessions.read(sessionId);
    const interpreted = streamJsonCliAdapter.parseLine(line);
    if (!session || !interpreted) return;
    const produced = interpreted.effects.some(
      (effect) => effect.type === "delta" || effect.type === "tool-started" || effect.type === "tool-finished",
    );
    const run = this.runs.get(sessionId);
    if (produced && run) run.sawOutput = true;
    this.deps.logs.append(
      session.id,
      this.deps.stamp({ kind: interpreted.logKind, summary: interpreted.summary, raw: interpreted.raw }),
    );
    for (const effect of interpreted.effects) {
      if (effect.type === "init") {
        if (effect.cliSessionId) session.cliSessionId = effect.cliSessionId;
        if (effect.model) session.model = effect.model;
        this.save(session, { immediate: true });
      } else if (effect.type === "delta") {
        this.pushEvent(session, { type: "assistant.delta", text: effect.text }, undefined, { immediate: false });
      } else if (effect.type === "tool-started") {
        this.pushEvent(
          session,
          {
            type: "tool.started",
            toolCallId: effect.toolCallId,
            name: effect.name,
            args: effect.args,
          },
          undefined,
          { immediate: false },
        );
      } else if (effect.type === "tool-finished") {
        this.pushEvent(
          session,
          {
            type: "tool.finished",
            toolCallId: effect.toolCallId,
            result: effect.result,
          },
          undefined,
          { immediate: true },
        );
        if (effect.file) {
          const hidden = this.deps.secrets();
          this.pushEvent(
            session,
            {
              type: "file.changed",
              path: redact(effect.file.path, hidden),
              op: effect.file.op,
              added: effect.file.added,
              removed: effect.file.removed,
              lines: effect.file.lines.map((item) => ({ ...item, text: redact(item.text, hidden) })),
              truncated: effect.file.truncated,
            },
            undefined,
            { immediate: true },
          );
        }
      } else if (effect.type === "turn-finished" && effect.ok && effect.usage) {
        const totals = addUsage(session.usageTotals ?? emptyUsage(), effect.usage);
        session.usageTotals = totals;
        session.lastUsage = effect.usage;
        this.pushEvent(
          session,
          {
            type: "usage.reported",
            turn: effect.usage,
            totals,
            durationMs: effect.durationMs,
          },
          undefined,
          { immediate: true },
        );
      } else if (effect.type === "turn-finished" && !effect.ok) {
        const liveRun = this.runs.get(session.id);
        if (liveRun && !liveRun.sawOutput) {
          liveRun.failureText += `\n${JSON.stringify(interpreted.raw)}`;
        } else {
          this.pushEvent(session, { type: "session.error", message: "运行失败", code: "result" });
        }
      }
    }
  }

  private settle(
    attemptId: number,
    sessionId: string,
    text: string,
    resumeId: string | undefined,
    keys: PoolKey[],
    offset: number,
    code: number,
    mode: ChatMode,
    planId?: string,
  ): void {
    const attempt = this.runs.get(sessionId);
    if (!attempt || attempt.id !== attemptId) return;
    const rotatable =
      !attempt.stopped &&
      !attempt.spawnFailed &&
      !attempt.sawOutput &&
      code !== 0 &&
      isAuthFailure(attempt.failureText) &&
      offset + 1 < keys.length &&
      keys[offset]?.id !== "provider-local";
    if (rotatable) {
      const next = keys[offset + 1];
      this.deps.logs.append(
        sessionId,
        this.deps.stamp({
          kind: "system",
          summary: "已切换密钥",
          raw: next ? { from: hintOf(keys[offset]!.secret), to: hintOf(next.secret) } : {},
        }),
      );
      const live = this.deps.sessions.read(sessionId);
      if (!live) {
        this.runs.delete(sessionId);
        return;
      }
      this.beginRun(live, text, resumeId, keys, offset + 1, mode, planId);
      return;
    }
    if (code === 0 && attempt.keyId !== "provider-local") this.deps.pool.preferId(attempt.keyId);
    if (this.runs.get(sessionId)?.id === attemptId) this.runs.delete(sessionId);
    const live = this.deps.sessions.read(sessionId);
    if (!live) return;
    if (!attempt.spawnFailed && code !== 0 && live.status !== "error") {
      const auth = !attempt.stopped && !attempt.sawOutput && isAuthFailure(attempt.failureText);
      this.pushEvent(live, { type: "session.error", message: auth ? "密钥不可用" : "运行失败", code: "exit" });
    }
    const again = this.deps.sessions.read(sessionId) ?? live;
    this.syncPlan(again, code, mode, planId, attempt.stopped, attempt.spawnFailed);
    this.pushEvent(
      again,
      { type: "session.finished", exitCode: code },
      {
        kind: "result",
        summary: "进程退出",
        raw: { exitCode: code },
      },
      { immediate: true },
    );
  }
}
