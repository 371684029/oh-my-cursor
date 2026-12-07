import fs from "node:fs";
import path from "node:path";
import { createServer, type Server } from "node:http";
import express, { type NextFunction, type Request, type Response } from "express";
import multer, { MulterError } from "multer";
import { WebSocketServer, type WebSocket } from "ws";
import {
  configBodySchema,
  addUsage,
  emptyUsage,
  interpretCliLine,
  keyBodySchema,
  grokConfigBodySchema,
  executePlanPrompt,
  lastTurn,
  messageBodySchema,
  planPatchSchema,
  providerBodySchema,
  sessionTitleBodySchema,
  terminalBodySchema,
  type AgentEvent,
  type AttachmentMeta,
  type ChatMode,
  sessionDiffFiles,
  type ConfigResponse,
  type LogEntry,
  type LogKind,
  type SessionResponse,
} from "@oh-my-cursor/protocol";
import { branchDiffFiles } from "./gitDiff.js";
import { attachmentStore } from "./attachments.js";
import { listWorkspaceFiles } from "./files.js";
import { grokConfigPath, PROVIDER_ENV_KEY, PROVIDER_LOGICAL_NAME, readGrokConfigFile, writeGrokConfigFile } from "./grokConfig.js";
import { planStore } from "./plans.js";
import { providerStore } from "./provider.js";
import { runWorkspaceCommand } from "./terminal.js";
import { hintOf, isAuthFailure, KeyPool, type PoolKey } from "./keys.js";
import { composePrompt } from "./prompt.js";
import { redact } from "./redact.js";
import { agentArgs, resolveCommand, startProcess, type SpawnFn, type SpawnRecord } from "./runner.js";
import {
  commandExists,
  configStore,
  defaultHome,
  isSessionId,
  logStore,
  sessionStore,
  type StoredConfig,
  validateWorkspace,
} from "./store.js";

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

export interface AppOptions {
  home?: string;
  spawnImpl?: SpawnFn;
  webRoot?: string;
}

export interface RunningApp {
  server: Server;
  spawns: SpawnRecord[];
  close: () => Promise<void>;
}

const LOG_KINDS = new Set<LogKind>(["system", "assistant", "tool", "result", "error"]);

function sendJson(res: Response, status: number, body: unknown): void {
  res.status(status).json(body);
}

export function createApp(options: AppOptions = {}): RunningApp {
  const home = options.home ?? defaultHome();
  const configs = configStore(home);
  const sessions = sessionStore(home);
  const logs = logStore(home);
  const pool = new KeyPool(home);
  const providers = providerStore(home);
  const attachments = attachmentStore(home);
  const plans = planStore(home);
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
  const app = express();
  const server = createServer(app);
  const sockets = new WebSocketServer({ server, path: "/ws" });
  const clients = new Map<string, Set<WebSocket>>();
  const spawns: SpawnRecord[] = [];
  const runs = new Map<string, Attempt>();
  let attemptSeq = 0;

  app.use(express.json({ limit: "1mb" }));

  const secrets = () => [...pool.secrets(), ...providers.secrets()];

  function runKeys(): PoolKey[] {
    const keys = pool.order();
    if (keys.length > 0) return keys;
    const stored = providers.read();
    if (providers.isRunnable(stored)) {
      return [{ id: "provider-local", secret: stored.secret, source: "local" }];
    }
    return [];
  }

  function stamp(entry: Omit<LogEntry, "time">): LogEntry {
    return { time: new Date().toISOString(), ...redact(entry, secrets()) };
  }

  function broadcast(sessionId: string, payload: unknown): void {
    const message = JSON.stringify(payload);
    for (const socket of clients.get(sessionId) ?? []) {
      if (socket.readyState === socket.OPEN) socket.send(message);
    }
  }

  function save(session: SessionResponse): void {
    sessions.write(redact(session, secrets()));
  }

  function pushEvent(session: SessionResponse, event: AgentEvent, log?: Omit<LogEntry, "time">): void {
    const safe = redact(event, secrets());
    session.blocks.push({ kind: "event", event: safe });
    if (event.type === "session.error") session.status = "error";
    if (event.type === "session.finished") {
      session.exitCode = event.exitCode;
      if (session.status !== "error") session.status = event.exitCode === 0 ? "done" : "error";
    }
    save(session);
    if (log) logs.append(session.id, stamp(log));
    broadcast(session.id, { type: "event", event: safe });
  }

  function published(config: StoredConfig): ConfigResponse {
    return { ...config, keys: pool.hints() };
  }

  function childEnv(key: PoolKey): NodeJS.ProcessEnv {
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

  function titles(): Map<string, string> {
    return new Map(sessions.list().map((session) => [session.id, session.title]));
  }

  app.get("/api/health", (_req, res) => {
    const config = configs.read();
    const command = resolveCommand(config.cursorBin);
    const keyCount = pool.list().length;
    const keyConfigured = keyCount > 0;
    const providerConfigured = providers.isRunnable();
    const authReady = keyConfigured || providerConfigured;
    const cliAvailable = commandExists(command.cmd);
    const workspaceValid = Boolean(config.workspaceRoot && validateWorkspace(config.workspaceRoot));
    const ids = [...runs.keys()];
    const busy = ids.length > 0;
    let message = "已连接";
    if (!authReady) message = "未配置密钥或第三方推理";
    else if (!workspaceValid) message = "仓库路径无效";
    else if (!cliAvailable) message = "命令行不可用";
    else if (busy) message = ids.length === 1 ? "1 个会话正在运行" : `${ids.length} 个会话正在运行`;
    else if (providerConfigured && !keyConfigured) message = "已连接（第三方推理）";
    res.json({
      ok: authReady && cliAvailable && workspaceValid,
      keyConfigured,
      keyCount,
      providerConfigured,
      cliAvailable,
      workspaceValid,
      busy,
      runningSessionId: ids[0],
      runningSessionIds: ids,
      message,
    });
  });

  app.get("/api/config", (_req, res) => {
    res.json(published(configs.read()));
  });

  app.put("/api/config", (req, res) => {
    const parsed = configBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: "配置无效" });
      return;
    }
    const cursorBin = parsed.data.cursorBin.trim();
    const model = parsed.data.model.trim();
    const known = secrets();
    if (
      /[\0\r\n]/.test(cursorBin) ||
      /[\0\r\n]/.test(model) ||
      known.some((secret) => cursorBin.includes(secret) || model.includes(secret))
    ) {
      sendJson(res, 400, { message: "配置无效" });
      return;
    }
    const workspaceRoot = validateWorkspace(parsed.data.workspaceRoot.trim());
    if (!workspaceRoot) {
      sendJson(res, 400, { message: "仓库路径无效" });
      return;
    }
    const config = { workspaceRoot, cursorBin, model, approval: "force" as const };
    configs.write(config);
    res.json(published(config));
  });

  app.get("/api/provider", (_req, res) => {
    res.json(providers.publish());
  });

  app.put("/api/provider", (req, res) => {
    const parsed = providerBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: "第三方配置无效" });
      return;
    }
    const data = parsed.data;
    if (data.enabled) {
      try {
        const probe = new URL(data.baseUrl);
        if (!/^https?:$/i.test(probe.protocol)) {
          sendJson(res, 400, { message: "接口地址无效" });
          return;
        }
      } catch {
        sendJson(res, 400, { message: "接口地址无效" });
        return;
      }
      if (!data.modelId.trim()) {
        sendJson(res, 400, { message: "请填写模型 ID" });
        return;
      }
    }
    try {
      providers.save({
        enabled: data.enabled,
        baseUrl: data.baseUrl,
        modelId: data.modelId,
        apiBackend: data.apiBackend,
        setAsDefault: data.setAsDefault,
        token: data.token,
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (code === "invalid_secret") {
        sendJson(res, 400, { message: "请填写 API 密钥" });
        return;
      }
      sendJson(res, 400, { message: "第三方配置无效" });
      return;
    }
    if (data.enabled) {
      const current = configs.read();
      const fromEnv = (process.env.CURSOR_CLI_BIN ?? "").trim();
      const cursorBin = current.cursorBin.trim() || fromEnv || "grok";
      const model = current.model.trim() || PROVIDER_LOGICAL_NAME;
      configs.write({ ...current, cursorBin, model, approval: "force" });
    }
    res.json(providers.publish());
  });

  app.get("/api/grok-config", (_req, res) => {
    res.json({ path: grokConfigPath(), content: readGrokConfigFile() });
  });

  app.put("/api/grok-config", (req, res) => {
    const parsed = grokConfigBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: "配置文件无效" });
      return;
    }
    if (secrets().some((secret) => parsed.data.content.includes(secret))) {
      sendJson(res, 400, { message: "请勿把密钥写进配置文件" });
      return;
    }
    writeGrokConfigFile(parsed.data.content);
    res.json({ path: grokConfigPath(), content: readGrokConfigFile() });
  });

  app.post("/api/keys", (req, res) => {
    const parsed = keyBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: "密钥无效" });
      return;
    }
    const added = pool.add(parsed.data.token);
    if (!added.ok) {
      sendJson(res, 400, { message: added.message });
      return;
    }
    res.json(added.hint);
  });

  app.delete("/api/keys/:id", (req, res) => {
    const removed = pool.remove(req.params.id);
    if (!removed.ok) {
      sendJson(res, removed.status, { message: removed.message });
      return;
    }
    res.json({ ok: true });
  });

  app.get("/api/sessions", (_req, res) => {
    res.json(sessions.list().map(({ blocks: _blocks, ...summary }) => summary));
  });

  app.post("/api/sessions", (_req, res) => {
    const session = sessions.create();
    sendJson(res, 201, session);
  });

  app.get("/api/sessions/:id", (req, res) => {
    const session = sessions.read(req.params.id);
    if (!session) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    res.json(redact(session, secrets()));
  });

  app.patch("/api/sessions/:id", (req, res) => {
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
    session.title = parsed.data.title;
    sessions.write(session);
    const { blocks: _blocks, ...summary } = session;
    res.json(redact(summary, secrets()));
  });

  app.delete("/api/sessions/:id", (req, res) => {
    if (!isSessionId(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    if (runs.has(req.params.id)) {
      sendJson(res, 409, { message: "当前有任务在运行" });
      return;
    }
    if (!sessions.read(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    sessions.remove(req.params.id);
    const logFile = path.join(home, "logs", `${req.params.id}.jsonl`);
    if (fs.existsSync(logFile)) fs.unlinkSync(logFile);
    res.json({ ok: true });
  });

  app.get("/api/files", (req, res) => {
    const workspace = validateWorkspace(configs.read().workspaceRoot);
    if (!workspace) {
      sendJson(res, 400, { message: "仓库路径无效" });
      return;
    }
    const query = typeof req.query.q === "string" ? req.query.q.slice(0, 200) : "";
    res.json({ files: listWorkspaceFiles(workspace, query) });
  });

  app.post("/api/sessions/:id/attachments", (req, res) => {
    if (!sessions.read(req.params.id)) {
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

  app.get("/api/attachments/:id", (req, res) => {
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
    res.setHeader("Content-Type", item.mediaType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.sendFile(real);
  });

  app.delete("/api/attachments/:id", (req, res) => {
    if (!attachments.remove(req.params.id)) {
      sendJson(res, 404, { message: "找不到附件" });
      return;
    }
    res.json({ ok: true });
  });

  app.post("/api/sessions/:id/messages", (req, res) => {
    const parsed = messageBodySchema.safeParse(req.body);
    if (!parsed.success) {
      const invalidMode = parsed.error.issues.some((issue) => issue.path[0] === "mode");
      sendJson(res, 400, { message: invalidMode ? "模式无效" : "请输入内容" });
      return;
    }
    const keys = runKeys();
    if (keys.length === 0) {
      sendJson(res, 400, { message: "未配置密钥或第三方推理" });
      return;
    }
    if (runs.has(req.params.id)) {
      sendJson(res, 409, { message: "这个会话已有任务在运行" });
      return;
    }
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
    const command = resolveCommand(config.cursorBin);
    if (!commandExists(command.cmd)) {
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
    const mode: ChatMode = parsed.data.mode;
    const visible = redact(parsed.data.text, secrets());
    const prompt = composePrompt({
      text: visible,
      mode,
      workspace,
      attachments: files.map((item) => ({ name: item.name, kind: item.kind, path: item.path })),
    });
    const shown = visible || (mode === "review" ? "代码审查" : metas[0]?.name || "");
    session.blocks.push({ kind: "user", text: shown, mode, attachments: metas });
    if (!session.title || session.title === "未命名") {
      session.title = shown.replace(/\s+/g, " ").trim().slice(0, 40) || "未命名";
    }
    session.cwd = workspace;
    session.status = "running";
    save(session);
    logs.append(session.id, stamp({ kind: "system", summary: "收到提示", raw: { text: shown, mode } }));
    pushEvent(session, { type: "session.started", sessionId: session.id, cwd: workspace }, {
      kind: "system",
      summary: "开始启动",
      raw: { cwd: workspace, mode },
    });
    beginRun(session, prompt, session.cliSessionId, keys, 0, mode);
    res.json({ ok: true, sessionId: session.id });
  });

  app.get("/api/plans", (req, res) => {
    const sessionId = typeof req.query.sessionId === "string" ? req.query.sessionId : "";
    res.json(plans.list(sessionId || undefined));
  });

  app.get("/api/plans/:id", (req, res) => {
    const plan = plans.read(req.params.id);
    if (!plan) {
      sendJson(res, 404, { message: "找不到计划" });
      return;
    }
    res.json(redact(plan, secrets()));
  });

  app.patch("/api/plans/:id", (req, res) => {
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

  app.post("/api/plans/:id/execute", (req, res) => {
    const plan = plans.read(req.params.id);
    if (!plan) {
      sendJson(res, 404, { message: "找不到计划" });
      return;
    }
    if (plan.status !== "draft") {
      sendJson(res, 409, { message: "这份计划不能执行" });
      return;
    }
    if (runs.has(plan.sessionId)) {
      sendJson(res, 409, { message: "这个会话已有任务在运行" });
      return;
    }
    const session = sessions.read(plan.sessionId);
    if (!session) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    const keys = runKeys();
    if (keys.length === 0) {
      sendJson(res, 400, { message: "未配置密钥或第三方推理" });
      return;
    }
    const workspace = validateWorkspace(configs.read().workspaceRoot);
    if (!workspace) {
      sendJson(res, 400, { message: "仓库路径无效" });
      return;
    }
    const command = resolveCommand(configs.read().cursorBin);
    if (!commandExists(command.cmd)) {
      sendJson(res, 400, { message: "命令行不可用" });
      return;
    }
    const text = redact(executePlanPrompt(plan), secrets());
    plans.mark(plan.id, "running");
    session.blocks.push({ kind: "user", text, mode: "agent", attachments: [] });
    session.cwd = workspace;
    session.status = "running";
    save(session);
    logs.append(session.id, stamp({ kind: "system", summary: "收到提示", raw: { text, mode: "agent", planId: plan.id } }));
    pushEvent(session, { type: "session.started", sessionId: session.id, cwd: workspace }, {
      kind: "system",
      summary: "开始启动",
      raw: { cwd: workspace, mode: "agent", planId: plan.id },
    });
    beginRun(session, text, session.cliSessionId, keys, 0, "agent", plan.id);
    res.json({ ok: true, sessionId: session.id });
  });

  app.post("/api/terminal", async (req, res) => {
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

  app.post("/api/sessions/:id/stop", (req, res) => {
    if (!isSessionId(req.params.id) || !sessions.read(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    const attempt = runs.get(req.params.id);
    if (!attempt) {
      sendJson(res, 409, { message: "没有正在运行的任务" });
      return;
    }
    logs.append(req.params.id, stamp({ kind: "system", summary: "已停止", raw: {} }));
    attempt.stopped = true;
    attempt.child.kill("SIGTERM");
    res.json({ ok: true });
  });

  app.get("/api/diff/branch", (_req, res) => {
    const workspace = validateWorkspace(configs.read().workspaceRoot);
    if (!workspace) {
      sendJson(res, 400, { message: "仓库路径无效" });
      return;
    }
    const { baseLabel, files } = branchDiffFiles(workspace);
    res.json({ baseLabel, files });
  });

  app.get("/api/diff/session/:id", (req, res) => {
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

  app.get("/api/logs", (_req, res) => {
    res.json(logs.list(titles()));
  });

  app.get("/api/logs/:id", (req, res) => {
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

  app.use("/api", (_req, res) => {
    sendJson(res, 404, { message: "找不到接口" });
  });

  const webRoot = options.webRoot;
  const indexHtml = webRoot ? path.join(webRoot, "index.html") : "";
  if (webRoot && fs.existsSync(indexHtml)) {
    app.use(express.static(webRoot));
    app.get(/^(?!\/api|\/ws).*/, (_req, res) => {
      res.sendFile(indexHtml);
    });
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(error);
    if (res.headersSent) return;
    sendJson(res, 500, { message: "网关内部错误" });
  });

  sockets.on("connection", (socket, request) => {
    const url = new URL(request.url ?? "", "http://127.0.0.1");
    const sessionId = url.searchParams.get("sessionId") ?? "";
    const session = sessions.read(sessionId);
    if (!session) {
      socket.close();
      return;
    }
    const group = clients.get(sessionId) ?? new Set<WebSocket>();
    group.add(socket);
    clients.set(sessionId, group);
    socket.send(JSON.stringify({ type: "replay", blocks: redact(session.blocks, secrets()) }));
    socket.on("close", () => {
      group.delete(socket);
    });
  });

  function beginRun(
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
      runs.delete(session.id);
      if (planId) plans.mark(planId, "draft");
      finish(session.id, 1, "密钥不可用");
      return;
    }
    const config = configs.read();
    const command = resolveCommand(config.cursorBin);
    const args = agentArgs(command.prefix, text, config.model, resumeId, mode);
    const env = childEnv(key);
    const attempt: Attempt = {
      id: ++attemptSeq,
      sessionId: session.id,
      child: undefined as unknown as Attempt["child"],
      stopped: false,
      spawnFailed: false,
      sawOutput: false,
      failureText: "",
      keyId: key.id,
      planId,
    };
    runs.set(session.id, attempt);
    spawns.push({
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
        spawnImpl: options.spawnImpl,
        onLine: (line) => onCliLine(session.id, line),
        onStderr: (stderr) => {
          const liveRun = runs.get(session.id);
          if (liveRun?.id === attempt.id) liveRun.failureText += `\n${stderr}`;
          const live = sessions.read(session.id);
          if (!live) return;
          logs.append(live.id, stamp({ kind: "error", summary: "标准错误", raw: { text: stderr } }));
        },
        onError: () => {
          const liveRun = runs.get(session.id);
          if (liveRun?.id === attempt.id) liveRun.spawnFailed = true;
          const live = sessions.read(session.id);
          if (!live) return;
          pushEvent(live, { type: "session.error", message: "启动失败", code: "spawn" }, {
            kind: "error",
            summary: "启动失败",
            raw: {},
          });
        },
        onClose: (code) => settle(attempt.id, session.id, text, resumeId, keys, offset, code, mode, planId),
      });
    } catch {
      attempt.spawnFailed = true;
      runs.delete(session.id);
      if (planId) plans.mark(planId, "draft");
      finish(session.id, 1, "启动失败", "spawn");
    }
  }

  function syncPlan(sessionId: string, code: number, mode: ChatMode, planId: string | undefined, stopped: boolean, spawnFailed: boolean): void {
    const ok = code === 0 && !stopped && !spawnFailed;
    if (planId) {
      plans.mark(planId, ok ? "done" : "draft");
      return;
    }
    if (mode !== "plan" || !ok) return;
    const session = sessions.read(sessionId);
    if (!session) return;
    const turn = lastTurn(session.blocks);
    const body = redact(turn.body, secrets()).trim();
    if (!body) return;
    plans.create({ sessionId, prompt: redact(turn.prompt, secrets()), body });
  }

  function finish(sessionId: string, code: number, message: string, errorCode = "exit"): void {
    const live = sessions.read(sessionId);
    if (!live) return;
    if (live.status !== "error") {
      pushEvent(live, { type: "session.error", message, code: errorCode }, {
        kind: "error",
        summary: message,
        raw: {},
      });
    }
    const again = sessions.read(sessionId) ?? live;
    pushEvent(again, { type: "session.finished", exitCode: code }, {
      kind: "result",
      summary: "进程退出",
      raw: { exitCode: code },
    });
  }

  function onCliLine(sessionId: string, line: string): void {
    const session = sessions.read(sessionId);
    const interpreted = interpretCliLine(line);
    if (!session || !interpreted) return;
    const produced = interpreted.effects.some(
      (effect) => effect.type === "delta" || effect.type === "tool-started" || effect.type === "tool-finished",
    );
    const run = runs.get(sessionId);
    if (produced && run) run.sawOutput = true;
    logs.append(session.id, stamp({ kind: interpreted.logKind, summary: interpreted.summary, raw: interpreted.raw }));
    for (const effect of interpreted.effects) {
      if (effect.type === "init") {
        if (effect.cliSessionId) session.cliSessionId = effect.cliSessionId;
        if (effect.model) session.model = effect.model;
        save(session);
      } else if (effect.type === "delta") {
        pushEvent(session, { type: "assistant.delta", text: effect.text });
      } else if (effect.type === "tool-started") {
        pushEvent(session, {
          type: "tool.started",
          toolCallId: effect.toolCallId,
          name: effect.name,
          args: effect.args,
        });
      } else if (effect.type === "tool-finished") {
        pushEvent(session, {
          type: "tool.finished",
          toolCallId: effect.toolCallId,
          result: effect.result,
        });
        if (effect.file) {
          const hidden = secrets();
          pushEvent(session, {
            type: "file.changed",
            path: redact(effect.file.path, hidden),
            op: effect.file.op,
            added: effect.file.added,
            removed: effect.file.removed,
            lines: effect.file.lines.map((line) => ({ ...line, text: redact(line.text, hidden) })),
            truncated: effect.file.truncated,
          });
        }
      } else if (effect.type === "turn-finished" && effect.ok && effect.usage) {
        const totals = addUsage(session.usageTotals ?? emptyUsage(), effect.usage);
        session.usageTotals = totals;
        session.lastUsage = effect.usage;
        pushEvent(session, {
          type: "usage.reported",
          turn: effect.usage,
          totals,
          durationMs: effect.durationMs,
        });
      } else if (effect.type === "turn-finished" && !effect.ok) {
        const run = runs.get(session.id);
        if (run && !run.sawOutput) {
          run.failureText += `\n${JSON.stringify(interpreted.raw)}`;
        } else {
          pushEvent(session, { type: "session.error", message: "运行失败", code: "result" });
        }
      }
    }
  }

  function settle(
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
    const attempt = runs.get(sessionId);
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
      logs.append(sessionId, stamp({
        kind: "system",
        summary: "已切换密钥",
        raw: next ? { from: hintOf(keys[offset].secret), to: hintOf(next.secret) } : {},
      }));
      const live = sessions.read(sessionId);
      if (!live) {
        runs.delete(sessionId);
        return;
      }
      beginRun(live, text, resumeId, keys, offset + 1, mode, planId);
      return;
    }
    if (code === 0 && attempt.keyId !== "provider-local") pool.preferId(attempt.keyId);
    if (runs.get(sessionId)?.id === attemptId) runs.delete(sessionId);
    const live = sessions.read(sessionId);
    if (!live) return;
    if (!attempt.spawnFailed && code !== 0 && live.status !== "error") {
      const auth = !attempt.stopped && !attempt.sawOutput && isAuthFailure(attempt.failureText);
      pushEvent(live, { type: "session.error", message: auth ? "密钥不可用" : "运行失败", code: "exit" });
    }
    const again = sessions.read(sessionId) ?? live;
    pushEvent(again, { type: "session.finished", exitCode: code }, {
      kind: "result",
      summary: "进程退出",
      raw: { exitCode: code },
    });
    syncPlan(sessionId, code, mode, planId, attempt.stopped, attempt.spawnFailed);
  }

  return {
    server,
    spawns,
    async close() {
      for (const attempt of runs.values()) {
        attempt.stopped = true;
        attempt.child?.kill("SIGTERM");
      }
      runs.clear();
      await new Promise<void>((resolve) => {
        sockets.close();
        server.close(() => resolve());
      });
    },
  };
}
