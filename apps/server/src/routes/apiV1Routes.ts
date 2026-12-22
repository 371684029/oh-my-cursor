import { Router, type Response } from "express";
import {
  AGENT_CHOICES,
  apiV1SessionCreateSchema,
  composerAppendSchema,
  composerClearSchema,
  composerPatchSchema,
  composerSendSchema,
  composerTypeSchema,
  shareCreateSchema,
  shellCollabConfigSchema,
  webhookTestSchema,
  type AgentCard,
  type ControlActor,
  type RunSseEvent,
  type RunState,
  type ShellWsFrame,
} from "@oh-my-cursor/protocol";
import type { artifactStore } from "../artifactStore.js";
import { ComposerConflictError, type composerStore } from "../composerStore.js";
import { redact } from "../redact.js";
import { RunStartError, type createRunService } from "../runService.js";
import type { runStore } from "../runStore.js";
import { apiV1AuthMode } from "../security.js";
import type { shellCollabStore } from "../shellCollabStore.js";
import { isSessionId, type sessionStore } from "../store.js";
import { deliverWebhook } from "../webhook.js";

function sendJson(res: Response, status: number, body: unknown): void {
  res.status(status).json(body);
}

function actorOf(res: Response, explicit?: ControlActor): ControlActor {
  if (explicit) return explicit;
  return res.locals.apiActor === "web" ? "web" : "api";
}

function requestOriginOf(req: { protocol: string; get(name: string): string | undefined }): string | undefined {
  const host = req.get("host");
  if (!host) return undefined;
  return `${req.protocol}://${host}`;
}

export interface ApiV1RouterDeps {
  sessions: ReturnType<typeof sessionStore>;
  composers: ReturnType<typeof composerStore>;
  runs: ReturnType<typeof runStore>;
  artifacts: ReturnType<typeof artifactStore>;
  collab: ReturnType<typeof shellCollabStore>;
  runService: ReturnType<typeof createRunService>;
  secrets: () => string[];
  broadcastShell: (frame: ShellWsFrame) => void;
  typingTimers: Map<string, ReturnType<typeof setTimeout>>;
  webhookFetchImpl?: typeof fetch;
  webhookDelaysMs?: number[];
}

function splitChunks(text: string, chunkSize: number): string[] {
  const chars = Array.from(text);
  const out: string[] = [];
  for (let i = 0; i < chars.length; i += chunkSize) {
    out.push(chars.slice(i, i + chunkSize).join(""));
  }
  return out;
}

export function createApiV1Router(deps: ApiV1RouterDeps): Router {
  const router = Router();
  const { sessions, composers, runs, artifacts, collab, runService, secrets, broadcastShell, typingTimers } = deps;

  function stopTyping(sessionId: string): void {
    const existing = typingTimers.get(sessionId);
    if (existing) {
      clearTimeout(existing);
      typingTimers.delete(sessionId);
    }
  }

  function handleComposerConflict(res: Response, error: unknown): boolean {
    if (!(error instanceof ComposerConflictError)) return false;
    sendJson(res, 409, {
      code: error.code,
      message: error.message,
      composer: error.composer,
    });
    return true;
  }

  router.get("/health", (_req, res) => {
    const authMode = apiV1AuthMode();
    res.json({
      ok: true,
      version: "3.0.0",
      protocol: "oh-my-cursor/v1",
      authMode,
      tokenEnabled: authMode === "loopback+bearer",
      callbackAllowlistConfigured: Boolean((process.env.OH_MY_CURSOR_CALLBACK_ALLOWLIST ?? "").trim()),
      webhookSecretConfigured: Boolean((process.env.OH_MY_CURSOR_WEBHOOK_SECRET ?? "").trim()),
    });
  });

  router.get("/agent-card", (_req, res) => {
    const card: AgentCard = {
      name: "oh-my-cursor",
      version: "3.0.0",
      protocol: "oh-my-cursor/v1",
      capabilities: {
        streaming: "sse+ws",
        sharedComposer: true,
        serverPacedTyping: true,
        planApproval: true,
        artifactLinks: ["log", "diff", "plan", "summary"],
        webhooks: true,
        authMode: apiV1AuthMode(),
      },
      agents: AGENT_CHOICES.map((agent) => ({ id: agent.id, label: agent.label })),
      modes: ["agent", "plan", "review"],
      endpoints: {
        health: "/api/v1/health",
        agentCard: "/api/v1/agent-card",
        collabConfig: "/api/v1/collab-config",
        sessions: "/api/v1/sessions",
        runs: "/api/v1/runs",
        revokeAllShares: "/api/v1/shares/revoke-all",
        webhookTest: "/api/v1/webhooks/test",
        publicShare: "/api/public/share/:token",
        shellWs: "/ws/shell",
      },
    };
    res.json(card);
  });

  router.get("/collab-config", (_req, res) => {
    res.json(collab.read());
  });

  router.put("/collab-config", (req, res) => {
    const parsed = shellCollabConfigSchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "配置无效" });
      return;
    }
    res.json(collab.write(parsed.data));
  });

  router.post("/sessions", (req, res) => {
    const parsed = apiV1SessionCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "参数无效" });
      return;
    }
    const created = sessions.create();
    if (parsed.data.title) {
      created.title = redact(parsed.data.title, secrets());
      sessions.write(created, { immediate: true });
    }
    const { blocks: _blocks, ...summary } = created;
    const actor = actorOf(res);
    broadcastShell({ type: "session.created", session: summary, source: actor });
    if (parsed.data.focus) {
      broadcastShell({ type: "session.focus", sessionId: created.id, source: actor });
    }
    sendJson(res, 201, {
      ...summary,
      focused: parsed.data.focus,
      composer: composers.get(created.id),
    });
  });

  router.post("/sessions/:id/focus", (req, res) => {
    if (!isSessionId(req.params.id) || !sessions.read(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    const actor = actorOf(res);
    broadcastShell({ type: "session.focus", sessionId: req.params.id, source: actor });
    res.json({ ok: true, sessionId: req.params.id });
  });

  router.get("/sessions/:id/composer", (req, res) => {
    if (!isSessionId(req.params.id) || !sessions.read(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    res.json(composers.get(req.params.id));
  });

  router.patch("/sessions/:id/composer", (req, res) => {
    if (!isSessionId(req.params.id) || !sessions.read(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    const parsed = composerPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "参数无效" });
      return;
    }
    const actor = actorOf(res, parsed.data.actor);
    if (actor === "web" && parsed.data.draft !== undefined) stopTyping(req.params.id);
    try {
      const result = composers.patch(req.params.id, {
        draft: parsed.data.draft,
        mode: parsed.data.mode,
        agentId: parsed.data.agentId,
        model: parsed.data.model,
        attachmentIds: parsed.data.attachmentIds,
        expectedRevision: parsed.data.expectedRevision,
        clientId: parsed.data.clientId,
        actor,
        humanTyping: parsed.data.humanTyping,
        force: parsed.data.force,
      });
      broadcastShell({
        type: "composer.updated",
        composer: result.composer,
        originClientId: parsed.data.clientId,
      });
      res.json(result.composer);
    } catch (error) {
      if (handleComposerConflict(res, error)) return;
      throw error;
    }
  });

  router.post("/sessions/:id/composer/append", (req, res) => {
    if (!isSessionId(req.params.id) || !sessions.read(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    const parsed = composerAppendSchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "参数无效" });
      return;
    }
    const actor = actorOf(res, parsed.data.actor);
    try {
      const result = composers.append(req.params.id, {
        text: parsed.data.text,
        seq: parsed.data.seq,
        expectedRevision: parsed.data.expectedRevision,
        clientId: parsed.data.clientId,
        actor,
        force: parsed.data.force,
      });
      if (!result.skippedSeq) {
        broadcastShell({
          type: "composer.updated",
          composer: result.composer,
          delta: result.delta,
          originClientId: parsed.data.clientId,
        });
      }
      res.json({ ...result.composer, skippedSeq: Boolean(result.skippedSeq) });
    } catch (error) {
      if (handleComposerConflict(res, error)) return;
      throw error;
    }
  });

  router.post("/sessions/:id/composer/type", (req, res) => {
    if (!isSessionId(req.params.id) || !sessions.read(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    const parsed = composerTypeSchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "参数无效" });
      return;
    }
    const sessionId = req.params.id;
    const actor = actorOf(res);
    stopTyping(sessionId);

    const chunks = splitChunks(parsed.data.text, parsed.data.chunkSize);
    if (parsed.data.replace) {
      try {
        const cleared = composers.clear(sessionId, {
          expectedRevision: parsed.data.expectedRevision,
          clientId: parsed.data.clientId,
          actor,
          force: parsed.data.force,
        });
        broadcastShell({
          type: "composer.updated",
          composer: cleared.composer,
          originClientId: parsed.data.clientId,
        });
      } catch (error) {
        if (handleComposerConflict(res, error)) return;
        throw error;
      }
    }

    if (parsed.data.delayMs === 0) {
      try {
        const updated = composers.append(sessionId, {
          text: parsed.data.text,
          clientId: parsed.data.clientId,
          actor,
          force: parsed.data.force,
        });
        broadcastShell({
          type: "composer.updated",
          composer: updated.composer,
          delta: updated.delta,
          originClientId: parsed.data.clientId,
        });
        res.json({ ok: true, chunks: chunks.length, composer: updated.composer });
      } catch (error) {
        if (handleComposerConflict(res, error)) return;
        throw error;
      }
      return;
    }

    let index = 0;
    const tick = () => {
      const chunk = chunks[index++];
      if (chunk === undefined) {
        typingTimers.delete(sessionId);
        return;
      }
      try {
        const result = composers.append(sessionId, {
          text: chunk,
          clientId: parsed.data.clientId,
          actor,
          force: parsed.data.force,
        });
        broadcastShell({
          type: "composer.updated",
          composer: result.composer,
          delta: result.delta,
          originClientId: parsed.data.clientId,
        });
      } catch {
        typingTimers.delete(sessionId);
        return;
      }
      if (index < chunks.length) {
        const timer = setTimeout(tick, parsed.data.delayMs);
        timer.unref?.();
        typingTimers.set(sessionId, timer);
      } else {
        typingTimers.delete(sessionId);
      }
    };

    try {
      const firstChunk = chunks[index++];
      if (firstChunk !== undefined) {
        const first = composers.append(sessionId, {
          text: firstChunk,
          clientId: parsed.data.clientId,
          actor,
          force: parsed.data.force,
        });
        broadcastShell({
          type: "composer.updated",
          composer: first.composer,
          delta: first.delta,
          originClientId: parsed.data.clientId,
        });
        if (index < chunks.length) {
          const timer = setTimeout(tick, parsed.data.delayMs);
          timer.unref?.();
          typingTimers.set(sessionId, timer);
        }
        sendJson(res, 202, { ok: true, chunks: chunks.length, delayMs: parsed.data.delayMs, composer: first.composer });
        return;
      }
    } catch (error) {
      if (handleComposerConflict(res, error)) return;
      throw error;
    }
    sendJson(res, 202, { ok: true, chunks: 0, delayMs: parsed.data.delayMs, composer: composers.get(sessionId) });
  });

  router.post("/sessions/:id/composer/clear", (req, res) => {
    if (!isSessionId(req.params.id) || !sessions.read(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    const parsed = composerClearSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "参数无效" });
      return;
    }
    stopTyping(req.params.id);
    try {
      const result = composers.clear(req.params.id, {
        expectedRevision: parsed.data.expectedRevision,
        clientId: parsed.data.clientId,
        actor: actorOf(res, parsed.data.actor),
        force: parsed.data.force,
      });
      broadcastShell({
        type: "composer.updated",
        composer: result.composer,
        originClientId: parsed.data.clientId,
      });
      res.json(result.composer);
    } catch (error) {
      if (handleComposerConflict(res, error)) return;
      throw error;
    }
  });

  router.post("/sessions/:id/composer/send", async (req, res) => {
    if (!isSessionId(req.params.id) || !sessions.read(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    const parsed = composerSendSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "参数无效" });
      return;
    }
    const sessionId = req.params.id;
    stopTyping(sessionId);
    const current = composers.get(sessionId);
    if (parsed.data.idempotencyKey) {
      const existing = runs.findByIdempotency(sessionId, parsed.data.idempotencyKey);
      if (existing) {
        sendJson(res, 200, {
          ...runService.buildRunDetail(existing, requestOriginOf(req)),
          reused: true,
        });
        return;
      }
    }
    if (parsed.data.expectedRevision !== undefined && parsed.data.expectedRevision !== current.revision) {
      sendJson(res, 409, { code: "revision_conflict", message: "输入舱内容已变化，请刷新后重试", composer: current });
      return;
    }
    const actor = actorOf(res);
    const text = (parsed.data.overrideText !== undefined ? parsed.data.overrideText : current.draft).trim();
    const mode = parsed.data.mode ?? current.mode;
    const attachmentIds = current.attachmentIds;
    if (!text && attachmentIds.length === 0 && mode !== "review") {
      sendJson(res, 400, { message: "请输入内容" });
      return;
    }
    try {
      const started = await runService.startPromptRun({
        sessionId,
        text,
        mode,
        attachmentIds,
        source: actor,
        agentId: parsed.data.agentId ?? current.agentId,
        model: parsed.data.model ?? current.model,
        idempotencyKey: parsed.data.idempotencyKey,
        callbackUrl: parsed.data.callbackUrl,
        externalRef: parsed.data.externalRef,
        autoShare: parsed.data.autoShare,
        includeWorkspaceDiff: parsed.data.includeWorkspaceDiff,
        requestOrigin: requestOriginOf(req),
      });
      if (!started.reused) {
        const cleared = composers.clear(sessionId, {
          actor,
          clientId: parsed.data.clientId,
          force: true,
          clearAttachments: true,
          immediate: true,
        });
        broadcastShell({
          type: "composer.updated",
          composer: cleared.composer,
          originClientId: parsed.data.clientId,
        });
      }
      sendJson(res, started.reused ? 200 : 202, {
        ...started.detail,
        reused: Boolean(started.reused),
      });
    } catch (error) {
      if (error instanceof RunStartError) {
        sendJson(res, error.status, { code: error.code, message: error.message });
        return;
      }
      throw error;
    }
  });

  router.get("/runs", (req, res) => {
    const sessionId = typeof req.query.sessionId === "string" ? req.query.sessionId : undefined;
    const externalRef = typeof req.query.externalRef === "string" ? req.query.externalRef : undefined;
    const state = typeof req.query.state === "string" ? (req.query.state as RunState) : undefined;
    const limit = typeof req.query.limit === "string" ? Number(req.query.limit) : undefined;
    res.json(runs.list({ sessionId, externalRef, state, limit: Number.isFinite(limit) ? limit : undefined }));
  });

  router.get("/runs/:runId", (req, res) => {
    const run = runs.read(req.params.runId);
    if (!run) {
      sendJson(res, 404, { message: "找不到任务" });
      return;
    }
    res.json(runService.buildRunDetail(run, requestOriginOf(req)));
  });

  router.post("/runs/:runId/approve", async (req, res) => {
    try {
      const result = await runService.approveRun(req.params.runId, actorOf(res), requestOriginOf(req));
      if (!result) {
        sendJson(res, 404, { message: "找不到任务" });
        return;
      }
      sendJson(res, 202, {
        ok: true,
        approvedRunId: result.approvedRun.id,
        execution: result.execution,
      });
    } catch (error) {
      if (error instanceof RunStartError) {
        sendJson(res, error.status, { code: error.code, message: error.message });
        return;
      }
      throw error;
    }
  });

  router.post("/runs/:runId/cancel", (req, res) => {
    const updated = runService.cancelRun(req.params.runId, actorOf(res));
    if (!updated) {
      sendJson(res, 404, { message: "找不到任务" });
      return;
    }
    res.json({ ok: true, run: runService.buildRunDetail(updated, requestOriginOf(req)) });
  });

  router.get("/runs/:runId/events", (req, res) => {
    const run = runs.read(req.params.runId);
    if (!run) {
      sendJson(res, 404, { message: "找不到任务" });
      return;
    }
    const headerId = req.get("last-event-id");
    const lastEventId = headerId !== undefined && /^\d+$/.test(headerId) ? Number(headerId) : 0;

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const writeEvent = (event: RunSseEvent) => {
      if (res.writableEnded) return;
      res.write(`id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`);
    };

    const unsubscribe = runService.subscribeRun(run.id, lastEventId, writeEvent);
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(": keep-alive\n\n");
    }, 15_000);
    heartbeat.unref?.();

    req.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  router.get("/runs/:runId/artifacts", (req, res) => {
    const run = runs.read(req.params.runId);
    if (!run) {
      sendJson(res, 404, { message: "找不到任务" });
      return;
    }
    res.json({
      runId: run.id,
      artifacts: runService.buildRunDetail(run, requestOriginOf(req)).artifacts,
    });
  });

  router.get("/artifacts/:artifactId", (req, res) => {
    const record = artifacts.read(req.params.artifactId);
    if (!record) {
      sendJson(res, 404, { message: "找不到产出物" });
      return;
    }
    const baseUrl = runService.resolveBaseUrl(requestOriginOf(req));
    res.json({
      ...record,
      meta: runService.toArtifactWithShare(record, baseUrl),
    });
  });

  router.post("/artifacts/:artifactId/share", (req, res) => {
    const parsed = shareCreateSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "参数无效" });
      return;
    }
    const share = runService.issueShare(req.params.artifactId, requestOriginOf(req), {
      expiresInSec: parsed.data.expiresInSec,
      ttl: parsed.data.ttl,
    });
    if (!share) {
      sendJson(res, 404, { message: "找不到产出物" });
      return;
    }
    sendJson(res, 201, share);
  });

  router.delete("/artifacts/:artifactId/share", (req, res) => {
    const record = artifacts.read(req.params.artifactId);
    if (!record) {
      sendJson(res, 404, { message: "找不到产出物" });
      return;
    }
    const revoked = runService.revokeShare(req.params.artifactId);
    res.json({ ok: true, revoked });
  });

  router.post("/shares/revoke-all", (_req, res) => {
    const revoked = runService.revokeAllShares();
    res.json({ ok: true, revoked });
  });

  router.post("/webhooks/test", async (req, res) => {
    const parsed = webhookTestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "参数无效" });
      return;
    }
    const url = parsed.data.callbackUrl || collab.read().defaultCallbackUrl;
    if (!url) {
      sendJson(res, 400, { message: "请先填写回调地址" });
      return;
    }
    const delivery = await deliverWebhook({
      url,
      event: "webhook.test",
      payload: {
        event: "webhook.test",
        message: "oh-my-cursor 测试回调",
        sentAt: new Date().toISOString(),
      },
      fetchImpl: deps.webhookFetchImpl,
      delaysMs: deps.webhookDelaysMs ?? [0],
    });
    sendJson(res, delivery.status === "delivered" ? 200 : 400, delivery);
  });

  return router;
}
