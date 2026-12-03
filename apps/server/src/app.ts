import { createServer, type Server } from "node:http";
import express, { type NextFunction, type Request, type Response } from "express";
import { WebSocketServer, type WebSocket } from "ws";
import {
  configBodySchema,
  interpretCliLine,
  messageBodySchema,
  type AgentEvent,
  type LogEntry,
  type LogKind,
  type SessionResponse,
} from "@oh-my-cursor/protocol";
import { redact } from "./redact.js";
import { agentArgs, resolveCommand, startProcess, type SpawnFn, type SpawnRecord } from "./runner.js";
import { commandExists, configStore, defaultHome, isSessionId, logStore, sessionStore, validateWorkspace } from "./store.js";

interface Running {
  sessionId: string;
  child: ReturnType<SpawnFn>;
  startedFailed: boolean;
}

export interface AppOptions {
  home?: string;
  spawnImpl?: SpawnFn;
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
  const app = express();
  const server = createServer(app);
  const sockets = new WebSocketServer({ server, path: "/ws" });
  const clients = new Map<string, Set<WebSocket>>();
  const spawns: SpawnRecord[] = [];
  let current: Running | null = null;

  app.use(express.json({ limit: "1mb" }));

  const secret = () => process.env.CURSOR_API_KEY;

  function stamp(entry: Omit<LogEntry, "time">): LogEntry {
    return { time: new Date().toISOString(), ...redact(entry, secret()) };
  }

  function broadcast(sessionId: string, payload: unknown): void {
    const message = JSON.stringify(payload);
    for (const socket of clients.get(sessionId) ?? []) {
      if (socket.readyState === socket.OPEN) socket.send(message);
    }
  }

  function save(session: SessionResponse): void {
    sessions.write(redact(session, secret()));
  }

  function pushEvent(session: SessionResponse, event: AgentEvent, log?: Omit<LogEntry, "time">): void {
    const safe = redact(event, secret());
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

  function titles(): Map<string, string> {
    return new Map(sessions.list().map((session) => [session.id, session.title]));
  }

  app.get("/api/health", (_req, res) => {
    const config = configs.read();
    const command = resolveCommand(config.cursorBin);
    const keyConfigured = Boolean(secret());
    const cliAvailable = commandExists(command.cmd);
    const workspaceValid = Boolean(config.workspaceRoot && validateWorkspace(config.workspaceRoot));
    const busy = current !== null;
    let message = "已连接";
    if (!keyConfigured) message = "未配置密钥";
    else if (!workspaceValid) message = "仓库路径无效";
    else if (!cliAvailable) message = "命令行不可用";
    else if (busy) message = "已有任务在运行";
    res.json({
      ok: keyConfigured && cliAvailable && workspaceValid,
      keyConfigured,
      cliAvailable,
      workspaceValid,
      busy,
      message,
    });
  });

  app.get("/api/config", (_req, res) => {
    res.json(configs.read());
  });

  app.put("/api/config", (req, res) => {
    const parsed = configBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: "配置无效" });
      return;
    }
    const cursorBin = parsed.data.cursorBin.trim();
    const model = parsed.data.model.trim();
    const key = secret();
    if (/[\0\r\n]/.test(cursorBin) || /[\0\r\n]/.test(model) || (key && key.length >= 8 && cursorBin.includes(key))) {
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
    res.json(config);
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
    res.json(redact(session, secret()));
  });

  app.post("/api/sessions/:id/messages", (req, res) => {
    const parsed = messageBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: "请输入内容" });
      return;
    }
    if (!secret()) {
      sendJson(res, 400, { message: "未配置密钥" });
      return;
    }
    if (current) {
      sendJson(res, 409, { message: "已有任务在运行" });
      return;
    }
    const session = sessions.read(req.params.id);
    if (!session) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    if (session.blocks.some((block) => block.kind === "user")) {
      sendJson(res, 400, { message: "这一版每次对话只发送一条" });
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
    const text = redact(parsed.data.text, secret());
    session.blocks.push({ kind: "user", text });
    session.title = text.replace(/\s+/g, " ").trim().slice(0, 24) || "未命名";
    session.cwd = workspace;
    session.status = "running";
    save(session);
    logs.append(session.id, stamp({ kind: "system", summary: "收到提示", raw: { text } }));

    const args = agentArgs(command.prefix, text, config.model);
    spawns.push({
      cmd: command.cmd,
      args,
      cwd: workspace,
      envHasKey: Boolean(secret()),
    });
    let child: Running["child"];
    try {
      child = startProcess({
        cmd: command.cmd,
        args,
        cwd: workspace,
        spawnImpl: options.spawnImpl,
        onLine: (line) => onCliLine(session.id, line),
        onStderr: (stderr) => {
          const live = sessions.read(session.id);
          if (!live) return;
          logs.append(live.id, stamp({ kind: "error", summary: "标准错误", raw: { text: stderr } }));
        },
        onError: () => {
          if (current?.sessionId === session.id) current.startedFailed = true;
          const live = sessions.read(session.id);
          if (!live) return;
          pushEvent(live, { type: "session.error", message: "启动失败", code: "spawn" }, {
            kind: "error",
            summary: "启动失败",
            raw: {},
          });
        },
        onClose: (code) => onClose(session.id, code),
      });
    } catch {
      pushEvent(session, { type: "session.error", message: "启动失败", code: "spawn" }, {
        kind: "error",
        summary: "启动失败",
        raw: {},
      });
      sendJson(res, 500, { message: "启动失败" });
      return;
    }
    current = { sessionId: session.id, child, startedFailed: false };
    pushEvent(session, { type: "session.started", sessionId: session.id, cwd: workspace }, {
      kind: "system",
      summary: "开始启动",
      raw: { cwd: workspace },
    });
    res.json({ ok: true, sessionId: session.id });
  });

  app.post("/api/sessions/:id/stop", (req, res) => {
    if (!isSessionId(req.params.id) || !sessions.read(req.params.id)) {
      sendJson(res, 404, { message: "找不到会话" });
      return;
    }
    if (!current || current.sessionId !== req.params.id) {
      sendJson(res, 409, { message: "没有正在运行的任务" });
      return;
    }
    logs.append(req.params.id, stamp({ kind: "system", summary: "已停止", raw: {} }));
    current.child.kill("SIGTERM");
    res.json({ ok: true });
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
    const entries = logs.read(req.params.id, kind ? (kind as LogKind) : undefined).map((entry) => redact(entry, secret()));
    if (entries.length === 0 && !logs.read(req.params.id).length) {
      sendJson(res, 404, { message: "找不到日志" });
      return;
    }
    res.json({ id: req.params.id, entries });
  });

  app.use("/api", (_req, res) => {
    sendJson(res, 404, { message: "找不到接口" });
  });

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
    socket.send(JSON.stringify({ type: "replay", blocks: redact(session.blocks, secret()) }));
    socket.on("close", () => {
      group.delete(socket);
    });
  });

  function onCliLine(sessionId: string, line: string): void {
    const session = sessions.read(sessionId);
    const interpreted = interpretCliLine(line);
    if (!session || !interpreted) return;
    logs.append(
      session.id,
      stamp({ kind: interpreted.logKind, summary: interpreted.summary, raw: interpreted.raw }),
    );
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
          pushEvent(session, { type: "file.changed", path: effect.file.path, op: effect.file.op });
        }
      } else if (effect.type === "turn-finished" && !effect.ok) {
        pushEvent(session, { type: "session.error", message: "运行失败", code: "result" });
      }
    }
  }

  function onClose(sessionId: string, code: number): void {
    const failed = current?.sessionId === sessionId && current.startedFailed;
    if (current?.sessionId === sessionId) current = null;
    const session = sessions.read(sessionId);
    if (!session) return;
    if (!failed && code !== 0 && session.status !== "error") {
      pushEvent(session, { type: "session.error", message: "运行失败", code: "exit" });
    }
    const live = sessions.read(sessionId) ?? session;
    pushEvent(live, { type: "session.finished", exitCode: code }, {
      kind: "result",
      summary: "进程退出",
      raw: { exitCode: code },
    });
  }

  return {
    server,
    spawns,
    async close() {
      if (current) {
        current.child.kill("SIGTERM");
        current = null;
      }
      await new Promise<void>((resolve) => {
        sockets.close();
        server.close(() => resolve());
      });
    },
  };
}
