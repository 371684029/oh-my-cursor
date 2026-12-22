import {
  executePlanPrompt,
  lastTurn,
  sessionDiffFiles,
  type AgentEvent,
  type AgentId,
  type ArtifactKind,
  type ArtifactRecord,
  type ArtifactWithShare,
  type AttachmentMeta,
  type ChatMode,
  type ControlActor,
  type DiffArtifactPayload,
  type LogEntry,
  type RunDetailResponse,
  type RunRecord,
  type RunSseEvent,
  type RunState,
  type RunSummary,
  type ShellWsFrame,
} from "@oh-my-cursor/protocol";
import { launchAgent } from "./agentRegistry.js";
import type { attachmentStore } from "./attachments.js";
import type { artifactStore } from "./artifactStore.js";
import type { composerStore } from "./composerStore.js";
import { branchDiffFiles } from "./gitDiff.js";
import type { planStore } from "./plans.js";
import { composePrompt } from "./prompt.js";
import { readPromptImage, type PromptImage } from "./promptImages.js";
import { redact } from "./redact.js";
import type { runStore } from "./runStore.js";
import type { SessionRunner, RunFinishInfo } from "./sessionRunner.js";
import type { shareStore } from "./shareStore.js";
import type { shellCollabStore } from "./shellCollabStore.js";
import { commandExists, type configStore, type logStore, type sessionStore, validateWorkspace } from "./store.js";
import { deliverWebhook } from "./webhook.js";

const MAX_SSE_BUFFER = 300;

interface RunStreamChannel {
  seq: number;
  buffer: RunSseEvent[];
  subscribers: Set<(event: RunSseEvent) => void>;
}

export class RunStartError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface RunServiceDeps {
  configs: ReturnType<typeof configStore>;
  sessions: ReturnType<typeof sessionStore>;
  logs: ReturnType<typeof logStore>;
  attachments: ReturnType<typeof attachmentStore>;
  plans: ReturnType<typeof planStore>;
  composers: ReturnType<typeof composerStore>;
  runs: ReturnType<typeof runStore>;
  artifacts: ReturnType<typeof artifactStore>;
  shares: ReturnType<typeof shareStore>;
  collab: ReturnType<typeof shellCollabStore>;
  runner: SessionRunner;
  secrets: () => string[];
  stamp: (entry: Omit<LogEntry, "time">) => LogEntry;
  broadcastShell: (frame: ShellWsFrame) => void;
  webhookFetchImpl?: typeof fetch;
  webhookDelaysMs?: number[];
}

export function toRunSummary(run: RunRecord): RunSummary {
  return {
    id: run.id,
    sessionId: run.sessionId,
    state: run.state,
    source: run.source,
    canceledBy: run.canceledBy,
    externalRef: run.externalRef,
    headline: run.summary?.headline || run.input.prompt.replace(/\s+/g, " ").trim().slice(0, 60) || "未命名任务",
    changedFilesCount: run.summary?.changedFilesCount ?? 0,
    planId: run.summary?.planId,
    createdAt: run.timing.createdAt,
    updatedAt: run.timing.updatedAt,
    finishedAt: run.timing.finishedAt,
  };
}

function summarizeText(raw: string): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (!clean) return "任务已结束";
  return clean.length > 72 ? `${clean.slice(0, 72)}…` : clean;
}

export function createRunService(deps: RunServiceDeps) {
  const channels = new Map<string, RunStreamChannel>();
  const canceledActors = new Map<string, ControlActor>();

  function getChannel(runId: string): RunStreamChannel {
    let ch = channels.get(runId);
    if (!ch) {
      ch = { seq: 0, buffer: [], subscribers: new Set() };
      channels.set(runId, ch);
    }
    return ch;
  }

  function emitSse(runId: string, type: RunSseEvent["type"], data: unknown): void {
    const ch = getChannel(runId);
    const event: RunSseEvent = {
      seq: ++ch.seq,
      type,
      time: new Date().toISOString(),
      data,
    };
    ch.buffer.push(event);
    if (ch.buffer.length > MAX_SSE_BUFFER) {
      ch.buffer.splice(0, ch.buffer.length - MAX_SSE_BUFFER);
    }
    for (const sub of ch.subscribers) sub(event);
  }

  function resolveBaseUrl(requestOrigin?: string): string {
    const configured = deps.collab.read().publicBaseUrl.trim().replace(/\/+$/, "");
    if (configured) return configured;
    if (requestOrigin) return requestOrigin.replace(/\/+$/, "");
    return "http://127.0.0.1:38787";
  }

  function toArtifactWithShare(record: ArtifactRecord, baseUrl: string): ArtifactWithShare {
    const share = deps.shares.findByArtifact(record.id);
    return {
      id: record.id,
      runId: record.runId,
      sessionId: record.sessionId,
      kind: record.kind,
      title: record.title,
      createdAt: record.createdAt,
      truncated: record.truncated,
      apiUrl: `${baseUrl}/api/v1/artifacts/${record.id}`,
      share: share
        ? {
            token: share.token,
            url: `${baseUrl}/s/${share.token}`,
            apiUrl: `${baseUrl}/api/public/share/${share.token}`,
            expiresAt: share.expiresAt,
          }
        : undefined,
    };
  }

  function buildRunDetail(run: RunRecord, requestOrigin?: string): RunDetailResponse {
    const baseUrl = resolveBaseUrl(requestOrigin);
    const kinds: ArtifactKind[] = ["summary", "diff", "plan", "log"];
    const artifactsList: ArtifactWithShare[] = [];
    for (const kind of kinds) {
      const id = run.artifactIds[kind];
      if (!id) continue;
      const record = deps.artifacts.read(id);
      if (record) artifactsList.push(toArtifactWithShare(record, baseUrl));
    }
    return {
      ...run,
      artifacts: artifactsList,
      eventsUrl: `${baseUrl}/api/v1/runs/${run.id}/events`,
      artifactsUrl: `${baseUrl}/api/v1/runs/${run.id}/artifacts`,
    };
  }

  function broadcastRunUpdate(run: RunRecord): void {
    deps.broadcastShell({ type: "run.updated", run: toRunSummary(run) });
  }

  async function fireWebhook(run: RunRecord, eventName: string, baseUrl: string): Promise<void> {
    const url = run.callbackUrl?.trim() || deps.collab.read().defaultCallbackUrl.trim();
    if (!url) return;
    const payload = {
      event: eventName,
      runId: run.id,
      sessionId: run.sessionId,
      state: run.state,
      source: run.source,
      canceledBy: run.canceledBy,
      externalRef: run.externalRef,
      summary: run.summary,
      links: run.shareLinks ?? {},
      runUrl: `${baseUrl}/runs/${run.id}`,
      finishedAt: run.timing.finishedAt,
    };
    const delivery = await deliverWebhook({
      url,
      event: eventName,
      payload,
      fetchImpl: deps.webhookFetchImpl,
      delaysMs: deps.webhookDelaysMs,
    });
    const latest = deps.runs.read(run.id) ?? run;
    latest.webhooks = [...(latest.webhooks ?? []), delivery];
    deps.runs.write(latest);
  }

  function mapAgentEventToSse(runId: string, event: AgentEvent): void {
    if (event.type === "assistant.delta") {
      emitSse(runId, "delta", { text: event.text });
    } else if (event.type === "tool.started" || event.type === "tool.finished") {
      emitSse(runId, "tool", event);
    } else if (event.type === "file.changed") {
      emitSse(runId, "file.changed", event);
    } else if (event.type === "plan.created") {
      emitSse(runId, "plan.created", { planId: event.planId });
    }
  }

  async function finalizeRun(
    runId: string,
    startBlockCount: number,
    startLogCount: number,
    info: RunFinishInfo,
    requestOrigin?: string,
  ): Promise<void> {
    const run = deps.runs.read(runId);
    if (!run) return;
    const session = deps.sessions.read(run.sessionId);
    const canceledBy = info.canceledBy ?? canceledActors.get(run.sessionId);
    canceledActors.delete(run.sessionId);

    let state: RunState;
    if (info.stopped) {
      state = "canceled";
      run.canceledBy = canceledBy ?? "web";
    } else if (info.spawnFailed || info.exitCode !== 0) {
      state = "failed";
    } else if (info.planId && run.input.mode === "plan") {
      state = "input_required";
    } else {
      state = "completed";
    }

    const turnBlocks = session ? session.blocks.slice(startBlockCount) : [];
    const sessionFiles = sessionDiffFiles(turnBlocks);
    const assistantText = turnBlocks
      .flatMap((block) =>
        block.kind === "event" && block.event.type === "assistant.delta" ? [block.event.text] : [],
      )
      .join("")
      .trim();

    let diffPayload: DiffArtifactPayload = {
      source: "session",
      files: sessionFiles,
    };

    if (run.input.includeWorkspaceDiff && session?.cwd) {
      try {
        const wsDiff = await branchDiffFiles(session.cwd);
        if (wsDiff.status === "ok") {
          diffPayload = {
            source: sessionFiles.length > 0 ? "both" : "workspace",
            files: sessionFiles,
            workspaceFiles: wsDiff.files,
            workspaceDiffNote: "工作区差异可能包含本次任务之外的改动",
          };
        } else {
          diffPayload = {
            source: "session",
            files: sessionFiles,
            workspaceDiffNote: wsDiff.error || "当前工作区无法读取 Git 差异",
          };
        }
      } catch {
        diffPayload = {
          source: "session",
          files: sessionFiles,
          workspaceDiffNote: "读取工作区差异失败",
        };
      }
    }

    const allLogs = deps.logs.read(run.sessionId);
    const runLogs = startLogCount < allLogs.length ? allLogs.slice(startLogCount) : allLogs.slice(-200);
    const plan = info.planId ? deps.plans.read(info.planId) : null;

    const headline =
      state === "canceled"
        ? `已取消（${run.canceledBy === "api" ? "API" : "人工"}）`
        : state === "failed"
          ? info.errorMessage || "运行失败"
          : state === "input_required"
            ? `已生成计划：${plan?.title || "待审批计划"}`
            : summarizeText(assistantText || run.input.prompt);

    const finishedAt = new Date().toISOString();
    run.state = state;
    run.timing.finishedAt = finishedAt;
    run.usage =
      info.usage || info.totals || info.contextWindow
        ? {
            turn: info.usage,
            totals: info.totals,
            contextWindow: info.contextWindow,
          }
        : undefined;
    run.summary = {
      headline,
      text: assistantText || info.errorMessage || "",
      changedFilesCount: sessionFiles.length,
      planId: info.planId,
      errorMessage: info.errorMessage,
    };

    const hidden = deps.secrets();
    const baseUrl = resolveBaseUrl(requestOrigin);
    const collab = deps.collab.read();
    const shouldAutoShare = run.input.autoShare ?? collab.autoShare;
    const shareLinks: Partial<Record<ArtifactKind, string>> = {};

    const logArt = deps.artifacts.create(
      {
        runId: run.id,
        sessionId: run.sessionId,
        kind: "log",
        title: `运行日志 · ${headline.slice(0, 32)}`,
        payload: { entries: runLogs },
      },
      hidden,
    );
    run.artifactIds.log = logArt.id;

    const diffArt = deps.artifacts.create(
      {
        runId: run.id,
        sessionId: run.sessionId,
        kind: "diff",
        title: `代码变更 (${sessionFiles.length} 个文件)`,
        payload: diffPayload,
      },
      hidden,
    );
    run.artifactIds.diff = diffArt.id;

    let planArt: ArtifactRecord | null = null;
    if (plan) {
      planArt = deps.artifacts.create(
        {
          runId: run.id,
          sessionId: run.sessionId,
          kind: "plan",
          title: plan.title || "执行计划",
          payload: {
            planId: plan.id,
            title: plan.title,
            status: plan.status,
            body: plan.body,
          },
        },
        hidden,
      );
      run.artifactIds.plan = planArt.id;
    }

    const createdArtifacts: ArtifactRecord[] = [logArt, diffArt, ...(planArt ? [planArt] : [])];

    if (shouldAutoShare) {
      for (const art of createdArtifacts) {
        const share = deps.shares.issue({
          artifactId: art.id,
          runId: run.id,
          kind: art.kind,
          ttl: collab.shareTtl,
        });
        shareLinks[art.kind] = `${baseUrl}/s/${share.token}`;
      }
    }

    const summaryArt = deps.artifacts.create(
      {
        runId: run.id,
        sessionId: run.sessionId,
        kind: "summary",
        title: `任务结论 · ${headline.slice(0, 32)}`,
        payload: {
          runId: run.id,
          sessionId: run.sessionId,
          headline,
          text: assistantText || info.errorMessage || "",
          state,
          source: run.source,
          canceledBy: run.canceledBy,
          changedFilesCount: sessionFiles.length,
          planId: info.planId,
          errorMessage: info.errorMessage,
          timing: { ...run.timing },
          usage: run.usage,
          links: { ...shareLinks },
        },
      },
      hidden,
    );
    run.artifactIds.summary = summaryArt.id;
    if (shouldAutoShare) {
      const share = deps.shares.issue({
        artifactId: summaryArt.id,
        runId: run.id,
        kind: "summary",
        ttl: collab.shareTtl,
      });
      shareLinks.summary = `${baseUrl}/s/${share.token}`;
    }
    run.shareLinks = shouldAutoShare ? shareLinks : undefined;
    deps.runs.write(run);

    for (const art of [...createdArtifacts, summaryArt]) {
      emitSse(run.id, "artifact.created", toArtifactWithShare(art, baseUrl));
    }
    emitSse(run.id, "status.updated", { state, canceledBy: run.canceledBy });
    emitSse(run.id, "run.finished", {
      runId: run.id,
      state,
      canceledBy: run.canceledBy,
      summary: run.summary,
      links: run.shareLinks ?? {},
    });
    broadcastRunUpdate(run);

    // Retention cleanup for old artifacts/shares.
    const keep = deps.runs.keepRunIds(collab.artifactRetentionRuns);
    deps.artifacts.pruneExcept(keep);
    deps.shares.pruneExceptRuns(keep);

    const eventName =
      state === "input_required"
        ? "run.input_required"
        : state === "canceled"
          ? "run.canceled"
          : state === "failed"
            ? "run.failed"
            : "run.completed";
    void fireWebhook(run, eventName, baseUrl);
  }

  async function startPromptRun(options: {
    sessionId: string;
    text: string;
    mode: ChatMode;
    attachmentIds: string[];
    source: ControlActor;
    agentId?: AgentId;
    model?: string;
    idempotencyKey?: string;
    callbackUrl?: string;
    externalRef?: string;
    autoShare?: boolean;
    includeWorkspaceDiff?: boolean;
    planId?: string;
    requestOrigin?: string;
  }): Promise<{ run: RunRecord; detail: RunDetailResponse; reused?: boolean }> {
    if (options.idempotencyKey) {
      const existing = deps.runs.findByIdempotency(options.sessionId, options.idempotencyKey);
      if (existing) {
        return { run: existing, detail: buildRunDetail(existing, options.requestOrigin), reused: true };
      }
    }

    const baseConfig = deps.configs.read();
    const effectiveAgentId = options.agentId ?? baseConfig.agentId;
    const effectiveModel = options.model ?? baseConfig.model;
    const keys = deps.runner.runKeys(effectiveAgentId);
    if (keys.length === 0) {
      throw new RunStartError(400, "no_keys", "未配置密钥或第三方推理");
    }
    if (!deps.runner.reserve(options.sessionId)) {
      throw new RunStartError(409, "session_busy", "这个会话已有任务在运行");
    }

    let started = false;
    try {
      const session = deps.sessions.read(options.sessionId);
      if (!session) {
        throw new RunStartError(404, "not_found", "找不到会话");
      }
      const workspace = validateWorkspace(baseConfig.workspaceRoot);
      if (!workspace) {
        throw new RunStartError(400, "invalid_workspace", "仓库路径无效");
      }
      const launch = launchAgent({ ...baseConfig, agentId: effectiveAgentId, model: effectiveModel });
      if (!commandExists(launch.cmd)) {
        throw new RunStartError(400, "cli_missing", "命令行不可用");
      }
      const stored = options.attachmentIds.map((id) => deps.attachments.get(id));
      if (stored.some((item) => !item || item.sessionId !== session.id)) {
        throw new RunStartError(400, "missing_attachment", "找不到附件");
      }
      const files = stored.flatMap((item) => (item ? [item] : []));
      const metas: AttachmentMeta[] = files.map(({ id, name, kind, mediaType, bytes }) => ({
        id,
        name,
        kind,
        mediaType,
        bytes,
      }));
      const images: PromptImage[] = [];
      const pathAttachments: Array<{ name: string; kind: "image" | "file"; path: string }> = [];
      for (const file of files) {
        const image = readPromptImage(file);
        if (image) images.push(image);
        else pathAttachments.push({ name: file.name, kind: file.kind, path: file.path });
      }
      const visible = redact(options.text, deps.secrets());
      const prompt = options.planId
        ? visible
        : await composePrompt({
            text: visible,
            mode: options.mode,
            workspace,
            attachments: pathAttachments,
          });
      const shown = visible || (options.mode === "review" ? "代码审查" : metas[0]?.name || "");
      const startBlockCount = session.blocks.length;
      const startLogCount = deps.logs.read(session.id).length;

      session.blocks.push({ kind: "user", text: shown, mode: options.mode, attachments: metas });
      if (!session.title || session.title === "未命名") {
        session.title = shown.replace(/\s+/g, " ").trim().slice(0, 40) || "未命名";
      }
      session.cwd = workspace;
      session.status = "running";
      deps.runner.save(session, { immediate: true });

      const run = deps.runs.create({
        sessionId: session.id,
        source: options.source,
        idempotencyKey: options.idempotencyKey,
        externalRef: options.externalRef,
        callbackUrl: options.callbackUrl,
        prompt: shown,
        mode: options.mode,
        agentId: effectiveAgentId,
        model: effectiveModel,
        attachmentIds: options.attachmentIds,
        includeWorkspaceDiff: options.includeWorkspaceDiff,
        autoShare: options.autoShare,
      });
      run.state = "working";
      run.timing.startedAt = new Date().toISOString();
      deps.runs.write(run);

      deps.logs.append(
        session.id,
        deps.stamp({ kind: "system", summary: "收到提示", raw: { text: shown, mode: options.mode, source: options.source, runId: run.id } }),
      );
      deps.runner.pushEvent(
        session,
        { type: "session.started", sessionId: session.id, cwd: workspace },
        { kind: "system", summary: "开始启动", raw: { cwd: workspace, mode: options.mode, runId: run.id } },
        { immediate: true },
      );

      emitSse(run.id, "status.updated", { state: "working", source: options.source });
      broadcastRunUpdate(run);

      deps.runner.beginRun(session, prompt, keys, 0, options.mode, options.planId, images, {
        runId: run.id,
        actor: options.source,
        agentId: options.agentId,
        model: options.model,
        onEvent: (event) => mapAgentEventToSse(run.id, event),
        onFinished: (info) => {
          void finalizeRun(run.id, startBlockCount, startLogCount, info, options.requestOrigin);
        },
      });
      started = true;
      return { run, detail: buildRunDetail(run, options.requestOrigin) };
    } finally {
      if (!started) deps.runner.releaseReservation(options.sessionId);
    }
  }

  function cancelRun(runId: string, actor: ControlActor): RunRecord | null {
    const run = deps.runs.read(runId);
    if (!run) return null;
    if (run.state !== "submitted" && run.state !== "working") return run;
    canceledActors.set(run.sessionId, actor);
    run.canceledBy = actor;
    deps.runs.write(run);
    deps.runner.stop(run.sessionId, actor);
    return run;
  }

  function markSessionStopActor(sessionId: string, actor: ControlActor): void {
    canceledActors.set(sessionId, actor);
    const active = deps.runs.activeForSession(sessionId);
    if (active) {
      active.canceledBy = actor;
      deps.runs.write(active);
    }
  }

  async function approveRun(
    runId: string,
    actor: ControlActor,
    requestOrigin?: string,
  ): Promise<{ approvedRun: RunRecord; execution: RunDetailResponse } | null> {
    const run = deps.runs.read(runId);
    if (!run) return null;
    const planId = run.summary?.planId;
    if (run.state !== "input_required" || !planId) {
      throw new RunStartError(409, "not_approvable", "当前任务不在待审批状态");
    }
    const plan = deps.plans.read(planId);
    if (!plan) {
      throw new RunStartError(404, "plan_not_found", "找不到关联计划");
    }
    if (plan.status !== "draft") {
      throw new RunStartError(409, "plan_not_draft", "这份计划不能重复执行");
    }
    const text = redact(executePlanPrompt(plan), deps.secrets());
    deps.plans.mark(plan.id, "running");
    let started: { run: RunRecord; detail: RunDetailResponse };
    try {
      started = await startPromptRun({
        sessionId: run.sessionId,
        text,
        mode: "agent",
        attachmentIds: [],
        source: actor,
        agentId: run.input.agentId,
        model: run.input.model,
        callbackUrl: run.callbackUrl,
        externalRef: run.externalRef,
        autoShare: run.input.autoShare,
        includeWorkspaceDiff: run.input.includeWorkspaceDiff,
        planId: plan.id,
        requestOrigin,
      });
    } catch (error) {
      deps.plans.mark(plan.id, "draft");
      throw error;
    }
    run.state = "completed";
    deps.runs.write(run);
    broadcastRunUpdate(run);
    return { approvedRun: run, execution: started.detail };
  }

  function subscribeRun(
    runId: string,
    lastEventId: number,
    onEvent: (event: RunSseEvent) => void,
  ): () => void {
    const ch = getChannel(runId);
    if (lastEventId >= 0) {
      for (const item of ch.buffer) {
        if (item.seq > lastEventId) onEvent(item);
      }
    }
    ch.subscribers.add(onEvent);
    return () => {
      ch.subscribers.delete(onEvent);
    };
  }

  function issueShare(artifactId: string, requestOrigin?: string, opts?: { expiresInSec?: number; ttl?: "permanent" | "7d" | "30d"; rotate?: boolean }) {
    const art = deps.artifacts.read(artifactId);
    if (!art) return null;
    const ttl = opts?.ttl ?? deps.collab.read().shareTtl;
    const share = deps.shares.issue({
      artifactId: art.id,
      runId: art.runId,
      kind: art.kind,
      ttl,
      expiresInSec: opts?.expiresInSec,
      rotate: opts?.rotate,
    });
    const baseUrl = resolveBaseUrl(requestOrigin);
    const run = deps.runs.read(art.runId);
    if (run) {
      run.shareLinks = { ...(run.shareLinks ?? {}), [art.kind]: `${baseUrl}/s/${share.token}` };
      deps.runs.write(run);
    }
    return {
      token: share.token,
      url: `${baseUrl}/s/${share.token}`,
      apiUrl: `${baseUrl}/api/public/share/${share.token}`,
      expiresAt: share.expiresAt,
      kind: art.kind,
      artifactId: art.id,
    };
  }

  function revokeShare(artifactId: string): number {
    const art = deps.artifacts.read(artifactId);
    if (!art) return 0;
    const count = deps.shares.revokeByArtifact(artifactId);
    const run = deps.runs.read(art.runId);
    if (run?.shareLinks?.[art.kind]) {
      const nextLinks = { ...run.shareLinks };
      delete nextLinks[art.kind];
      run.shareLinks = Object.keys(nextLinks).length > 0 ? nextLinks : undefined;
      deps.runs.write(run);
    }
    return count;
  }

  function revokeAllShares(): number {
    const count = deps.shares.revokeAll();
    for (const item of deps.runs.list({ limit: 200 })) {
      const run = deps.runs.read(item.id);
      if (run?.shareLinks) {
        run.shareLinks = undefined;
        deps.runs.write(run);
      }
    }
    return count;
  }

  return {
    resolveBaseUrl,
    toArtifactWithShare,
    buildRunDetail,
    startPromptRun,
    cancelRun,
    markSessionStopActor,
    approveRun,
    subscribeRun,
    emitSse,
    issueShare,
    revokeShare,
    revokeAllShares,
  };
}
