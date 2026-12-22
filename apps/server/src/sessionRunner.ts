import {
  addUsage,
  agentNeedsGatewayAuth,
  emptyUsage,
  lastTurn,
  type AgentEvent,
  type AgentId,
  type ChatMode,
  type ControlActor,
  type LogEntry,
  type SessionResponse,
  type TokenUsage,
} from "@oh-my-cursor/protocol";
import { launchAgent } from "./agentRegistry.js";
import { openAcpAgent, type AcpEffect, type AcpHandle } from "./acpClient.js";
import { priorTranscript } from "./priorTurns.js";
import type { PromptImage } from "./promptImages.js";
import { PROVIDER_ENV_KEY } from "./grokConfig.js";
import { hintOf, isAuthFailure, type KeyPool, type PoolKey } from "./keys.js";
import type { planStore } from "./plans.js";
import type { providerStore } from "./provider.js";
import { redact } from "./redact.js";
import type { SpawnFn, SpawnRecord } from "./runner.js";
import type { configStore, logStore, sessionStore } from "./store.js";

export interface RunFinishInfo {
  exitCode: number;
  stopped: boolean;
  canceledBy?: ControlActor;
  spawnFailed: boolean;
  errorMessage?: string;
  planId?: string;
  usage?: TokenUsage;
  totals?: TokenUsage;
  contextWindow?: { used: number; size: number };
}

export interface RunMeta {
  runId?: string;
  actor?: ControlActor;
  agentId?: AgentId;
  model?: string;
  onEvent?: (event: AgentEvent) => void;
  onPlanCreated?: (planId: string) => void;
  onFinished?: (info: RunFinishInfo) => void;
}

interface Attempt {
  id: number;
  sessionId: string;
  stopped: boolean;
  canceledBy?: ControlActor;
  spawnFailed: boolean;
  sawOutput: boolean;
  failureText: string;
  errorMessage?: string;
  keyId: string;
  planId?: string;
  createdPlanId?: string;
  planBody?: string;
  planDismissed?: boolean;
  lastUsage?: TokenUsage;
  totals?: TokenUsage;
  contextWindow?: { used: number; size: number };
  meta?: RunMeta;
  cancelTimer?: ReturnType<typeof setTimeout>;
}

interface LiveAgent {
  keyId: string;
  signature: string;
  cwd: string;
  handle: AcpHandle;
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
  private readonly starting = new Set<string>();
  private readonly agents = new Map<string, LiveAgent>();
  private attemptSeq = 0;

  constructor(private readonly deps: SessionRunnerDeps) {}

  has(sessionId: string): boolean {
    return this.runs.has(sessionId) || this.starting.has(sessionId);
  }

  reserve(sessionId: string): boolean {
    if (this.has(sessionId)) return false;
    this.starting.add(sessionId);
    return true;
  }

  releaseReservation(sessionId: string): void {
    this.starting.delete(sessionId);
  }

  runningIds(): string[] {
    return [...new Set([...this.runs.keys(), ...this.starting])];
  }

  runKeys(agentIdOverride?: AgentId): PoolKey[] {
    const agentId = agentIdOverride ?? this.deps.configs.read().agentId;
    if (!agentNeedsGatewayAuth(agentId)) {
      return [{ id: "external", secret: "", source: "local" }];
    }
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
    this.runs.get(session.id)?.meta?.onEvent?.(safe);
  }

  stop(sessionId: string, actor: ControlActor = "web"): boolean {
    const attempt = this.runs.get(sessionId);
    if (!attempt) return false;
    this.deps.logs.append(sessionId, this.deps.stamp({ kind: "system", summary: "已停止", raw: { by: actor } }));
    attempt.stopped = true;
    attempt.canceledBy = attempt.canceledBy ?? actor;
    const handle = this.agents.get(sessionId)?.handle;
    handle?.cancel();
    attempt.cancelTimer = setTimeout(() => {
      if (this.runs.get(sessionId)?.id === attempt.id) handle?.kill();
    }, 3000);
    attempt.cancelTimer.unref?.();
    return true;
  }

  release(sessionId: string): void {
    const live = this.agents.get(sessionId);
    this.agents.delete(sessionId);
    live?.handle.kill();
  }

  closeAll(): void {
    for (const attempt of this.runs.values()) {
      attempt.stopped = true;
      if (attempt.cancelTimer) clearTimeout(attempt.cancelTimer);
    }
    for (const live of this.agents.values()) live.handle.kill();
    this.agents.clear();
    this.runs.clear();
    this.starting.clear();
  }

  private childEnv(agentId: AgentId, key: PoolKey): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete env.CURSOR_API_KEYS;
    if (agentId === "cursor") {
      if (key.secret) env.CURSOR_API_KEY = key.secret;
      delete env[PROVIDER_ENV_KEY];
      return env;
    }
    if (agentId === "grok") {
      if (key.id === "provider-local") {
        env[PROVIDER_ENV_KEY] = key.secret;
        delete env.CURSOR_API_KEY;
      } else if (key.secret) {
        env.CURSOR_API_KEY = key.secret;
        env.XAI_API_KEY = key.secret;
      }
      return env;
    }
    delete env.CURSOR_API_KEY;
    delete env[PROVIDER_ENV_KEY];
    return env;
  }

  beginRun(
    session: SessionResponse,
    text: string,
    keys: PoolKey[],
    offset: number,
    mode: ChatMode,
    planId?: string,
    images: PromptImage[] = [],
    meta?: RunMeta,
  ): void {
    const key = keys[offset];
    if (!key) {
      this.runs.delete(session.id);
      if (planId) this.deps.plans.mark(planId, "draft");
      this.finish(session.id, 1, "密钥不可用");
      meta?.onFinished?.({
        exitCode: 1,
        stopped: false,
        spawnFailed: false,
        errorMessage: "密钥不可用",
        planId,
      });
      return;
    }
    const attempt: Attempt = {
      id: ++this.attemptSeq,
      sessionId: session.id,
      stopped: false,
      spawnFailed: false,
      sawOutput: false,
      failureText: "",
      keyId: key.id,
      planId,
      meta,
    };
    this.starting.delete(session.id);
    this.runs.set(session.id, attempt);
    void this.execute(attempt, text, keys, offset, mode, planId, images);
  }

  private async execute(
    attempt: Attempt,
    text: string,
    keys: PoolKey[],
    offset: number,
    mode: ChatMode,
    planId?: string,
    images: PromptImage[] = [],
  ): Promise<void> {
    const key = keys[offset];
    if (!key) return;
    const session = this.deps.sessions.read(attempt.sessionId);
    if (!session) {
      this.runs.delete(attempt.sessionId);
      return;
    }
    try {
      const opened = await this.openAgent(session, key, attempt.meta);
      if (this.runs.get(session.id)?.id !== attempt.id) return;
      if (attempt.stopped) {
        this.finishTurn(attempt, 0, mode, planId);
        return;
      }
      const prior = opened.fresh ? priorTranscript(session.blocks, (value) => redact(value, this.deps.secrets())) : "";
      const prompt = prior
        ? `进程刚启动，下面是这个对话里已经发生过的内容。请把它当作上下文，不要复述。\n\n${prior}\n\n用户现在说：\n${text}`
        : text;
      const result = await opened.handle.prompt({
        text: prompt,
        mode,
        images,
        onEffect: (effect) => this.onEffect(attempt, effect),
      });
      if (this.runs.get(session.id)?.id !== attempt.id) return;
      attempt.sawOutput = attempt.sawOutput || result.sawOutput;
      attempt.failureText += result.failureText;
      attempt.spawnFailed = result.spawnFailed;
      if (attempt.stopped) result.exitCode = 0;
      const rotatable =
        !attempt.stopped &&
        !attempt.spawnFailed &&
        !attempt.sawOutput &&
        result.exitCode !== 0 &&
        isAuthFailure(attempt.failureText) &&
        offset + 1 < keys.length &&
        key.id !== "provider-local";
      if (rotatable) {
        const next = keys[offset + 1];
        this.deps.logs.append(
          session.id,
          this.deps.stamp({
            kind: "system",
            summary: "已切换密钥",
            raw: next ? { from: hintOf(key.secret), to: hintOf(next.secret) } : {},
          }),
        );
        this.agents.get(session.id)?.handle.kill();
        this.agents.delete(session.id);
        const live = this.deps.sessions.read(session.id);
        if (!live) {
          this.runs.delete(session.id);
          return;
        }
        this.beginRun(live, text, keys, offset + 1, mode, planId, images, attempt.meta);
        return;
      }
      if (result.exitCode === 0 && attempt.keyId !== "provider-local" && attempt.keyId !== "external") {
        this.deps.pool.preferId(attempt.keyId);
      }
      this.finishTurn(attempt, attempt.stopped ? 0 : result.exitCode, mode, planId);
    } catch (error) {
      if (this.runs.get(attempt.sessionId)?.id !== attempt.id) return;
      attempt.spawnFailed = true;
      attempt.failureText += error instanceof Error ? error.message : String(error);
      this.finishTurn(attempt, 1, mode, planId);
    }
  }

  private async openAgent(
    session: SessionResponse,
    key: PoolKey,
    override?: { agentId?: AgentId; model?: string },
  ): Promise<{ handle: AcpHandle; fresh: boolean }> {
    const baseConfig = this.deps.configs.read();
    const config = override?.agentId || override?.model !== undefined
      ? {
          ...baseConfig,
          agentId: override.agentId ?? baseConfig.agentId,
          model: override.model !== undefined ? override.model : baseConfig.model,
        }
      : baseConfig;
    const launch = launchAgent(config);
    const signature = [launch.cmd, ...launch.args].join("\0");
    const existing = this.agents.get(session.id);
    if (
      existing &&
      existing.handle.alive &&
      existing.keyId === key.id &&
      existing.signature === signature &&
      existing.cwd === session.cwd
    ) {
      return { handle: existing.handle, fresh: false };
    }
    existing?.handle.kill();
    const env = this.childEnv(launch.agentId, key);
    const record: SpawnRecord = {
      cmd: launch.cmd,
      args: launch.args,
      cwd: session.cwd,
      envHasKey: Boolean(env.CURSOR_API_KEY || env[PROVIDER_ENV_KEY] || env.XAI_API_KEY),
      keyHint: key.secret ? hintOf(key.secret) : "",
      envHasPool: Boolean(env.CURSOR_API_KEYS),
    };
    this.deps.spawns.push(record);
    const handle = await openAcpAgent({
      launch,
      cwd: session.cwd,
      env,
      spawnImpl: this.deps.spawnImpl,
    });
    record.pid = handle.child.pid;
    if (handle.alive) {
      this.agents.set(session.id, { keyId: key.id, signature, cwd: session.cwd, handle });
    } else {
      this.agents.delete(session.id);
    }
    return { handle, fresh: true };
  }

  private onEffect(attempt: Attempt, effect: AcpEffect): void {
    const session = this.deps.sessions.read(attempt.sessionId);
    if (!session || this.runs.get(session.id)?.id !== attempt.id) return;
    if (effect.type === "delta" || effect.type === "tool-started" || effect.type === "tool-finished") {
      attempt.sawOutput = true;
    }
    if (effect.type === "delta") {
      this.pushEvent(session, { type: "assistant.delta", text: effect.text }, undefined, { immediate: false });
      return;
    }
    if (effect.type === "tool-started") {
      this.pushEvent(
        session,
        { type: "tool.started", toolCallId: effect.toolCallId, name: effect.name, args: effect.args },
        { kind: "tool", summary: effect.name, raw: { args: effect.args } },
        { immediate: false },
      );
      return;
    }
    if (effect.type === "tool-finished") {
      this.pushEvent(
        session,
        { type: "tool.finished", toolCallId: effect.toolCallId, result: effect.result },
        { kind: "tool", summary: effect.name, raw: { result: effect.result } },
        { immediate: true },
      );
      for (const file of effect.files) {
        const hidden = this.deps.secrets();
        this.pushEvent(
          session,
          {
            type: "file.changed",
            path: redact(file.path, hidden),
            op: file.op,
            added: file.added,
            removed: file.removed,
            lines: file.lines.map((item) => ({ ...item, text: redact(item.text, hidden) })),
            truncated: file.truncated,
          },
          undefined,
          { immediate: true },
        );
      }
      return;
    }
    if (effect.type === "context") {
      attempt.contextWindow = { used: effect.used, size: effect.size };
      this.pushEvent(session, { type: "context.reported", used: effect.used, size: effect.size }, undefined, { immediate: true });
      return;
    }
    if (effect.type === "notice") {
      this.pushEvent(
        session,
        { type: "notice", severity: effect.severity, title: effect.title, description: effect.description },
        { kind: "system", summary: effect.title, raw: { severity: effect.severity } },
        { immediate: true },
      );
      return;
    }
    if (effect.type === "usage") {
      const totals = addUsage(session.usageTotals ?? emptyUsage(), effect.usage);
      session.usageTotals = totals;
      session.lastUsage = effect.usage;
      attempt.lastUsage = effect.usage;
      attempt.totals = totals;
      this.pushEvent(
        session,
        { type: "usage.reported", turn: effect.usage, totals },
        undefined,
        { immediate: true },
      );
      return;
    }
    if (effect.type === "mode") {
      session.agentMode = effect.modeId;
      this.save(session, { immediate: true });
      return;
    }
    if (effect.removed) {
      attempt.planDismissed = true;
      attempt.planBody = "";
      return;
    }
    attempt.planDismissed = false;
    attempt.planBody = effect.body;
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

  private finishTurn(attempt: Attempt, code: number, mode: ChatMode, planId?: string): void {
    if (attempt.cancelTimer) clearTimeout(attempt.cancelTimer);
    if (this.runs.get(attempt.sessionId)?.id !== attempt.id) return;
    const live = this.deps.sessions.read(attempt.sessionId);
    if (!live) {
      this.runs.delete(attempt.sessionId);
      return;
    }
    if (attempt.spawnFailed) {
      attempt.errorMessage = "启动失败，请安装或升级这个代理";
      this.pushEvent(live, { type: "session.error", message: attempt.errorMessage, code: "spawn" }, {
        kind: "error",
        summary: "启动失败",
        raw: {},
      });
    } else if (!attempt.stopped && code !== 0 && live.status !== "error") {
      const auth = !attempt.sawOutput && isAuthFailure(attempt.failureText);
      attempt.errorMessage = auth ? "密钥不可用" : "运行失败";
      this.pushEvent(live, { type: "session.error", message: attempt.errorMessage, code: "exit" }, {
        kind: "error",
        summary: attempt.errorMessage,
        raw: {},
      });
    }
    const again = this.deps.sessions.read(attempt.sessionId) ?? live;
    const createdPlanId = this.syncPlanWithReturn(
      again,
      code,
      mode,
      planId,
      attempt.stopped,
      attempt.spawnFailed,
      attempt.planBody,
      attempt.planDismissed,
    );
    if (createdPlanId) {
      attempt.createdPlanId = createdPlanId;
      this.pushEvent(again, { type: "plan.created", planId: createdPlanId }, undefined, { immediate: true });
      attempt.meta?.onPlanCreated?.(createdPlanId);
    }
    this.pushEvent(
      again,
      { type: "session.finished", exitCode: code },
      { kind: "result", summary: "进程退出", raw: { exitCode: code } },
      { immediate: true },
    );
    this.runs.delete(attempt.sessionId);
    attempt.meta?.onFinished?.({
      exitCode: code,
      stopped: attempt.stopped,
      canceledBy: attempt.canceledBy,
      spawnFailed: attempt.spawnFailed,
      errorMessage: attempt.errorMessage,
      planId: createdPlanId ?? planId,
      usage: attempt.lastUsage,
      totals: attempt.totals ?? again.usageTotals,
      contextWindow: attempt.contextWindow,
    });
  }

  private syncPlanWithReturn(
    session: SessionResponse,
    code: number,
    mode: ChatMode,
    planId: string | undefined,
    stopped: boolean,
    spawnFailed: boolean,
    planBody: string | undefined,
    planDismissed = false,
  ): string | undefined {
    const ok = code === 0 && !stopped && !spawnFailed;
    if (planId) {
      this.deps.plans.mark(planId, ok ? "done" : "draft");
      return undefined;
    }
    const fromAgent = planBody?.trim() ?? "";
    if (planDismissed && !fromAgent) return undefined;
    if (!ok || (mode !== "plan" && !fromAgent)) return undefined;
    const turn = lastTurn(session.blocks);
    const body = redact(fromAgent || turn.body, this.deps.secrets()).trim();
    if (!body) return undefined;
    const created = this.deps.plans.create({
      sessionId: session.id,
      prompt: redact(turn.prompt, this.deps.secrets()),
      body,
    });
    return created.id;
  }
}
