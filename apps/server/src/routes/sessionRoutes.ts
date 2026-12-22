import fs from "node:fs";
import path from "node:path";
import { Router, type Response } from "express";
import multer, { MulterError } from "multer";
import {
  diffCommitBodySchema,
  diffDiscardBodySchema,
  diffStageBodySchema,
  executePlanPrompt,
  messageBodySchema,
  planPatchSchema,
  sessionDiffFiles,
  sessionTitleBodySchema,
  terminalBodySchema,
  type AttachmentMeta,
  type ChatMode,
  type LogEntry,
  type LogKind,
} from "@oh-my-cursor/protocol";
import { attachmentResponseHeaders, type attachmentStore } from "../attachments.js";
import {
  branchDiffFiles,
  commitStaged,
  discardFile,
  GitActionError,
  stageFiles,
  unstageFiles,
  workspaceUnavailableDiff,
} from "../gitDiff.js";
import type { planStore } from "../plans.js";
import { composePrompt } from "../prompt.js";
import { readPromptImage, type PromptImage } from "../promptImages.js";
import { launchAgent } from "../agentRegistry.js";
import { redact } from "../redact.js";
import type { composerStore } from "../composerStore.js";
import { RunStartError, type createRunService } from "../runService.js";
import type { SessionRunner } from "../sessionRunner.js";
import { commandExists, isSessionId, type configStore, type logStore, type sessionStore, validateWorkspace } from "../store.js";
import { runWorkspaceCommand } from "../terminal.js";

const LOG_KINDS = new Set<LogKind>(["system", "assistant", "tool", "result", "error"]);

function sendJson(res: Response, status: number, body: unknown): void {
  res.status(status).json(body);
}

export function createSessionRouter(deps: {
  home: string;
  configs: ReturnType<typeof configStore>;
  sessions: ReturnType<typeof sessionStore>;
  logs: ReturnType<typeof logStore>;
  attachments: ReturnType<typeof attachmentStore>;
  plans: ReturnType<typeof planStore>;
  runner: SessionRunner;
  composers?: ReturnType<typeof composerStore>;
  runService?: ReturnType<typeof createRunService>;
  secrets: () => string[];
  stamp: (entry: Omit<LogEntry, "time">) => LogEntry;
}): Router {
  const router = Router();
  const { home, configs, sessions, logs, attachments, plans, runner, composers, runService, secrets, stamp } = deps;
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

  function titles(): Map<string, string> {
    return new Map(sessions.list().map((session) => [session.id, session.title]));
  }

  router.get("/sessions", (_req, res) => {
    res.json(sessions.list());
  });

  router.post("/sessions", (_req, res) => {
    const session = sessions.create();
    sendJson(res, 201, session);
  });

  router.get("/sessions/:id", (req, res) => {
    const session = sessions.read(req.params.id);
    if (!session) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    res.json(redact(session, secrets()));
  });

  router.patch("/sessions/:id", (req, res) => {
    if (!isSessionId(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    const parsed = sessionTitleBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "标题无效" });
      return;
    }
    const session = sessions.read(req.params.id);
    if (!session) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    session.title = redact(parsed.data.title, secrets());
    sessions.write(session, { immediate: true });
    const { blocks: _blocks, ...summary } = session;
    res.json(redact(summary, secrets()));
  });

  router.delete("/sessions/:id", (req, res) => {
    if (!isSessionId(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    if (runner.has(req.params.id)) {
      sendJson(res, 409, { message: "当前有任务在运行" });
      return;
    }
    if (!sessions.read(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    runner.release(req.params.id);
    composers?.remove(req.params.id);
    sessions.remove(req.params.id);
    logs.remove(req.params.id);
    attachments.removeBySession(req.params.id);
    res.json({ ok: true });
  });

  router.post("/sessions/:id/attachments", (req, res) => {
    if (!isSessionId(req.params.id) || !sessions.read(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    upload.single("file")(req, res, (error) => {
      if (error) {
        const tooBig = error instanceof MulterError && error.code === "LIMIT_FILE_SIZE";
        sendJson(res, 400, { message: tooBig ? "文件太大" : "文件无效" });
        return;
      }
      const file = req.file;
      if (!file) {
        sendJson(res, 400, { message: "请选择文件" });
        return;
      }
      const saved = attachments.save(req.params.id, {
        buffer: file.buffer,
        originalName: file.originalname,
        mediaType: file.mimetype,
        bytes: file.size,
      });
      if (!saved.ok) {
        sendJson(res, 400, { message: saved.message });
        return;
      }
      res.json(saved.meta);
    });
  });

  router.get("/attachments/:id", (req, res) => {
    const item = attachments.get(req.params.id);
    const root = path.join(home, "uploads");
    if (!item) {
      sendJson(res, 404, { message: "找不到附件" });
      return;
    }
    let real = "";
    let realRoot = "";
    try {
      real = fs.realpathSync(item.path);
      realRoot = fs.realpathSync(root);
    } catch {
      sendJson(res, 404, { message: "找不到附件" });
      return;
    }
    if (real !== realRoot && !real.startsWith(`${realRoot}${path.sep}`)) {
      sendJson(res, 404, { message: "找不到附件" });
      return;
    }
    const headers = attachmentResponseHeaders(real, item.name);
    res.setHeader("Content-Type", headers.contentType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (headers.disposition) res.setHeader("Content-Disposition", headers.disposition);
    res.sendFile(real);
  });

  router.delete("/attachments/:id", (req, res) => {
    if (!attachments.remove(req.params.id)) {
      sendJson(res, 404, { message: "找不到附件" });
      return;
    }
    res.json({ ok: true });
  });

  router.post("/sessions/:id/messages", async (req, res) => {
    const parsed = messageBodySchema.safeParse(req.body);
    if (!parsed.success) {
      const invalidMode = parsed.error.issues.some((issue) => issue.path[0] === "mode");
      sendJson(res, 400, { message: invalidMode ? "模式无效" : "请输入内容" });
      return;
    }
    if (runService) {
      try {
        const origin = req.get("host") ? `${req.protocol}://${req.get("host")}` : undefined;
        const started = await runService.startPromptRun({
          sessionId: req.params.id,
          text: parsed.data.text,
          mode: parsed.data.mode,
          attachmentIds: parsed.data.attachmentIds,
          source: "web",
          requestOrigin: origin,
        });
        composers?.clear(req.params.id, { actor: "web", force: true, clearAttachments: true, immediate: true });
        res.json({ ok: true, sessionId: req.params.id, runId: started.run.id });
        return;
      } catch (error) {
        if (error instanceof RunStartError) {
          sendJson(res, error.status, { message: error.message });
          return;
        }
        throw error;
      }
    }
    const keys = runner.runKeys();
    if (keys.length === 0) {
      sendJson(res, 400, { message: "未配置密钥或第三方推理" });
      return;
    }
    if (!runner.reserve(req.params.id)) {
      sendJson(res, 409, { message: "这个会话已有任务在运行" });
      return;
    }
    let started = false;
    try {
      const session = sessions.read(req.params.id);
      if (!session) {
        sendJson(res, 404, { message: "找不到会话" });
        return;
      }
      const config = configs.read();
      const workspace = validateWorkspace(config.workspaceRoot);
      if (!workspace) {
        sendJson(res, 400, { message: "仓库路径无效" });
        return;
      }
      const launch = launchAgent(config);
      if (!commandExists(launch.cmd)) {
        sendJson(res, 400, { message: "命令行不可用" });
        return;
      }
      const stored = parsed.data.attachmentIds.map((id) => attachments.get(id));
      if (stored.some((item) => !item || item.sessionId !== session.id)) {
        sendJson(res, 400, { message: "找不到附件" });
        return;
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
      const mode: ChatMode = parsed.data.mode;
      const visible = redact(parsed.data.text, secrets());
      const prompt = await composePrompt({
        text: visible,
        mode,
        workspace,
        attachments: pathAttachments,
      });
      const shown = visible || (mode === "review" ? "代码审查" : metas[0]?.name || "");
      session.blocks.push({ kind: "user", text: shown, mode, attachments: metas });
      if (!session.title || session.title === "未命名") {
        session.title = shown.replace(/\s+/g, " ").trim().slice(0, 40) || "未命名";
      }
      session.cwd = workspace;
      session.status = "running";
      runner.save(session, { immediate: true });
      logs.append(session.id, stamp({ kind: "system", summary: "收到提示", raw: { text: shown, mode } }));
      runner.pushEvent(
        session,
        { type: "session.started", sessionId: session.id, cwd: workspace },
        {
          kind: "system",
          summary: "开始启动",
          raw: { cwd: workspace, mode },
        },
        { immediate: true },
      );
      runner.beginRun(session, prompt, keys, 0, mode, undefined, images);
      started = true;
      res.json({ ok: true, sessionId: session.id });
    } finally {
      if (!started) runner.releaseReservation(req.params.id);
    }
  });

  router.post("/sessions/:id/stop", (req, res) => {
    if (!isSessionId(req.params.id) || !sessions.read(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    runService?.markSessionStopActor(req.params.id, "web");
    if (!runner.stop(req.params.id, "web")) {
      sendJson(res, 409, { message: "没有正在运行的任务" });
      return;
    }
    res.json({ ok: true });
  });

  router.get("/plans", (req, res) => {
    const sessionId = typeof req.query.sessionId === "string" ? req.query.sessionId : "";
    res.json(plans.list(sessionId || undefined));
  });

  router.get("/plans/:id", (req, res) => {
    const plan = plans.read(req.params.id);
    if (!plan) {
      sendJson(res, 404, { message: "找不到计划" });
      return;
    }
    res.json(redact(plan, secrets()));
  });

  router.patch("/plans/:id", (req, res) => {
    const plan = plans.read(req.params.id);
    if (!plan) {
      sendJson(res, 404, { message: "找不到计划" });
      return;
    }
    if (plan.status !== "draft") {
      sendJson(res, 409, { message: "这份计划不能修改" });
      return;
    }
    const parsed = planPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "没有要修改的内容" });
      return;
    }
    const next = {
      ...plan,
      title: parsed.data.title ?? plan.title,
      body: parsed.data.body !== undefined ? redact(parsed.data.body, secrets()) : plan.body,
      status: parsed.data.status ?? plan.status,
      updatedAt: new Date().toISOString(),
    };
    plans.write(next);
    res.json(next);
  });

  router.post("/plans/:id/execute", async (req, res) => {
    const plan = plans.read(req.params.id);
    if (!plan) {
      sendJson(res, 404, { message: "找不到计划" });
      return;
    }
    if (plan.status !== "draft") {
      sendJson(res, 409, { message: "这份计划不能执行" });
      return;
    }
    if (runService) {
      const text = redact(executePlanPrompt(plan), secrets());
      plans.mark(plan.id, "running");
      try {
        const origin = req.get("host") ? `${req.protocol}://${req.get("host")}` : undefined;
        const started = await runService.startPromptRun({
          sessionId: plan.sessionId,
          text,
          mode: "agent",
          attachmentIds: [],
          source: "web",
          planId: plan.id,
          requestOrigin: origin,
        });
        res.json({ ok: true, sessionId: plan.sessionId, runId: started.run.id });
        return;
      } catch (error) {
        plans.mark(plan.id, "draft");
        if (error instanceof RunStartError) {
          sendJson(res, error.status, { message: error.message });
          return;
        }
        throw error;
      }
    }
    if (!runner.reserve(plan.sessionId)) {
      sendJson(res, 409, { message: "这个会话已有任务在运行" });
      return;
    }
    let started = false;
    try {
      const session = sessions.read(plan.sessionId);
      if (!session) {
        sendJson(res, 404, { message: "找不到会话" });
        return;
      }
      const keys = runner.runKeys();
      if (keys.length === 0) {
        sendJson(res, 400, { message: "未配置密钥或第三方推理" });
        return;
      }
      const workspace = validateWorkspace(configs.read().workspaceRoot);
      if (!workspace) {
        sendJson(res, 400, { message: "仓库路径无效" });
        return;
      }
      const launch = launchAgent(configs.read());
      if (!commandExists(launch.cmd)) {
        sendJson(res, 400, { message: "命令行不可用" });
        return;
      }
      const text = redact(executePlanPrompt(plan), secrets());
      plans.mark(plan.id, "running");
      session.blocks.push({ kind: "user", text, mode: "agent", attachments: [] });
      session.cwd = workspace;
      session.status = "running";
      runner.save(session, { immediate: true });
      logs.append(session.id, stamp({ kind: "system", summary: "收到提示", raw: { text, mode: "agent", planId: plan.id } }));
      runner.pushEvent(
        session,
        { type: "session.started", sessionId: session.id, cwd: workspace },
        {
          kind: "system",
          summary: "开始启动",
          raw: { cwd: workspace, mode: "agent", planId: plan.id },
        },
        { immediate: true },
      );
      runner.beginRun(session, text, keys, 0, "agent", plan.id);
      started = true;
      res.json({ ok: true, sessionId: session.id });
    } finally {
      if (!started) runner.releaseReservation(plan.sessionId);
    }
  });

  router.post("/terminal", async (req, res) => {
    const parsed = terminalBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "请输入命令" });
      return;
    }
    const workspace = validateWorkspace(configs.read().workspaceRoot);
    if (!workspace) {
      sendJson(res, 400, { message: "仓库路径无效" });
      return;
    }
    const result = await runWorkspaceCommand(workspace, parsed.data.command);
    res.json(result);
  });

  router.get("/diff/branch", async (_req, res) => {
    const rawWorkspace = configs.read().workspaceRoot.trim();
    if (!rawWorkspace) {
      res.json(workspaceUnavailableDiff("unconfigured"));
      return;
    }
    const workspace = validateWorkspace(rawWorkspace);
    if (!workspace) {
      res.json(workspaceUnavailableDiff("invalid", rawWorkspace));
      return;
    }
    try {
      res.json(await branchDiffFiles(workspace));
    } catch {
      sendJson(res, 500, { message: "Git 操作失败" });
    }
  });

  async function handleGitAction(res: Response, action: (workspace: string) => Promise<unknown>): Promise<void> {
    const rawWorkspace = configs.read().workspaceRoot.trim();
    if (!rawWorkspace) {
      sendJson(res, 400, { message: "尚未配置仓库路径，请先在设置中选择工作区目录" });
      return;
    }
    const workspace = validateWorkspace(rawWorkspace);
    if (!workspace) {
      sendJson(res, 400, { message: "仓库路径无效" });
      return;
    }
    try {
      const payload = await action(workspace);
      res.json(payload);
    } catch (error) {
      if (error instanceof GitActionError) {
        sendJson(res, error.status, { message: error.message });
        return;
      }
      sendJson(res, 500, { message: "Git 操作失败" });
    }
  }

  router.post("/diff/stage", (req, res) => {
    const parsed = diffStageBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "参数无效" });
      return;
    }
    void handleGitAction(res, async (workspace) => {
      await stageFiles(workspace, parsed.data);
      return { ok: true, diff: await branchDiffFiles(workspace) };
    });
  });

  router.post("/diff/unstage", (req, res) => {
    const parsed = diffStageBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "参数无效" });
      return;
    }
    void handleGitAction(res, async (workspace) => {
      await unstageFiles(workspace, parsed.data);
      return { ok: true, diff: await branchDiffFiles(workspace) };
    });
  });

  router.post("/diff/discard", (req, res) => {
    const parsed = diffDiscardBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "参数无效" });
      return;
    }
    void handleGitAction(res, async (workspace) => {
      await discardFile(workspace, parsed.data.path, parsed.data.untracked);
      return { ok: true, diff: await branchDiffFiles(workspace) };
    });
  });

  router.post("/diff/commit", (req, res) => {
    const parsed = diffCommitBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "请输入提交说明" });
      return;
    }
    void handleGitAction(res, async (workspace) => {
      const commit = await commitStaged(workspace, parsed.data.message);
      return { ...commit, diff: await branchDiffFiles(workspace) };
    });
  });

  router.get("/diff/session/:id", (req, res) => {
    if (!isSessionId(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    const session = sessions.read(req.params.id);
    if (!session) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    res.json({
      sessionId: session.id,
      title: session.title,
      files: sessionDiffFiles(session.blocks),
    });
  });

  router.get("/logs", (_req, res) => {
    res.json(logs.list(titles()));
  });

  router.get("/logs/:id", (req, res) => {
    if (!isSessionId(req.params.id)) {
      sendJson(res, 404, { message: "找不到日志" });
      return;
    }
    const kind = typeof req.query.kind === "string" ? req.query.kind : "";
    if (kind && !LOG_KINDS.has(kind as LogKind)) {
      sendJson(res, 400, { message: "筛选无效" });
      return;
    }
    const entries = logs.read(req.params.id, kind ? (kind as LogKind) : undefined).map((entry) => redact(entry, secrets()));
    if (entries.length === 0 && !logs.read(req.params.id).length) {
      sendJson(res, 404, { message: "找不到日志" });
      return;
    }
    res.json({ id: req.params.id, entries });
  });

  return router;
}
