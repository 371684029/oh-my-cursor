import crypto from "node:crypto";
import http from "node:http";
import express, { type NextFunction, type Request, type Response } from "express";
import { WebSocketServer, type WebSocket } from "ws";
import {
  MAX_PROMPT_CHARS,
  messages,
  postMessageSchema,
  putConfigSchema,
  type AgentEvent,
  type LogKind,
  type LogLine,
  type ServerMessage,
  type SessionState,
} from "@oh-my-cursor/protocol";
import { AgentRunner, type RunnerEnv } from "./agentRunner.js";
import { normalizeModel } from "./prompt.js";
import { RuntimeStore, runtimeHome } from "./store.js";
import { resolveWorkspace } from "./workspace.js";

export type StartOptions = {
  host?: string;
  port?: number;
  home?: string;
  env?: RunnerEnv;
};

const logKinds = new Set<LogKind>(["system", "assistant", "tool", "result", "error"]);

export async function startServer(options: StartOptions = {}) {
  const env = options.env ?? process.env;
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 8787;
  const store = new RuntimeStore(options.home ?? runtimeHome(env));
  store.ensure();
  const runner = new AgentRunner(store, env);
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", async (_req, res) => {
    const health = await runner.health();
    health.workspaceOk = Boolean(resolveWorkspace(health.workspaceRoot));
    res.json(health);
  });

  app.get("/api/config", (_req, res) => {
    res.json(store.readConfig());
  });

  app.put("/api/config", (req, res) => {
    const parsed = putConfigSchema.safeParse(req.body);
    if (!parsed.success) return fail(res, 400, messages.badWorkspace, "BAD_WORKSPACE");
    const workspace = resolveWorkspace(parsed.data.workspaceRoot);
    if (!workspace) return fail(res, 400, messages.badWorkspace, "BAD_WORKSPACE");
    const current = store.readConfig();
    const model = normalizeModel(parsed.data.model ?? current.model);
    if (model === null) return fail(res, 400, messages.badModel, "BAD_MODEL");
    if (runner.isBusy()) return fail(res, 409, messages.busy, "BUSY");
    const next = { ...current, workspaceRoot: workspace, model, approval: "force" as const };
    store.writeConfig(next);
    res.json(next);
  });

  app.get("/api/sessions", (_req, res) => {
    res.json(store.listSessions());
  });

  app.post("/api/sessions", (_req, res) => {
    const config = store.readConfig();
    const cwd = resolveWorkspace(config.workspaceRoot);
    if (!cwd) return fail(res, 400, messages.badWorkspace, "BAD_WORKSPACE");
    const session = emptySession(cwd, config.model);
    store.saveSession(session);
    res.status(201).json(session);
  });

  app.get("/api/sessions/:id", (req, res) => {
    const session = store.readSession(paramId(req));
    if (!session) return fail(res, 404, messages.notFound, "NOT_FOUND");
    res.json(session);
  });

  app.post("/api/sessions/:id/messages", (req, res) => {
    const session = store.readSession(paramId(req));
    if (!session) return fail(res, 404, messages.notFound, "NOT_FOUND");
    const parsed = postMessageSchema.safeParse(req.body);
    const text = parsed.success ? parsed.data.text.trim() : "";
    if (!text) return fail(res, 400, messages.emptyPrompt, "EMPTY");
    if (text.length > MAX_PROMPT_CHARS) return fail(res, 400, messages.promptTooLong, "PROMPT_TOO_LONG");
    if (session.prompt || session.status !== "idle") {
      return fail(res, 409, messages.oneShot, "ONE_SHOT");
    }
    if (runner.isBusy()) return fail(res, 409, messages.busy, "BUSY");
    if (!env.CURSOR_API_KEY) return fail(res, 400, messages.noKey, "NO_KEY");
    const config = store.readConfig();
    const cwd = resolveWorkspace(config.workspaceRoot);
    if (!cwd) return fail(res, 400, messages.badWorkspace, "BAD_WORKSPACE");
    const model = normalizeModel(config.model);
    if (model === null) return fail(res, 400, messages.badModel, "BAD_MODEL");
    session.cwd = cwd;
    session.model = model;
    runner.start(session, text);
    res.status(202).json(store.readSession(session.id));
  });

  app.post("/api/sessions/:id/stop", (req, res) => {
    const session = store.readSession(paramId(req));
    if (!session) return fail(res, 404, messages.notFound, "NOT_FOUND");
    const stopped = runner.stop(session.id);
    res.json({ ok: true, stopped });
  });

  app.get("/api/logs", (_req, res) => {
    res.json(store.listRuns());
  });

  app.get("/api/logs/:id", (req, res) => {
    const id = paramId(req);
    if (!store.readSession(id)) return fail(res, 404, messages.notFound, "NOT_FOUND");
    const kind = typeof req.query.kind === "string" ? req.query.kind : "";
    if (kind && !logKinds.has(kind as LogKind)) {
      return fail(res, 400, "筛选无效", "BAD_KIND");
    }
    res.json(store.readLog(id, kind ? (kind as LogKind) : undefined));
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(error);
    if (!res.headersSent) fail(res, 500, messages.spawnFailed, "INTERNAL");
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: "/ws" });
  const sockets = new Set<WebSocket>();

  const sendTo = (sessionId: string, message: ServerMessage) => {
    const payload = JSON.stringify(message);
    for (const socket of sockets) {
      const bound = (socket as WebSocket & { sessionId?: string }).sessionId;
      if (bound === sessionId && socket.readyState === socket.OPEN) socket.send(payload);
    }
  };

  runner.on("event", (sessionId: string, event: AgentEvent) => sendTo(sessionId, event));
  runner.on("log", (sessionId: string, line: LogLine) => sendTo(sessionId, { type: "log.line", line }));

  wss.on("connection", (socket, request) => {
    const url = new URL(request.url ?? "/ws", "http://127.0.0.1");
    const sessionId = url.searchParams.get("sessionId") ?? "";
    const session = store.readSession(sessionId);
    if (!session) {
      socket.close(1008, "找不到会话");
      return;
    }
    (socket as WebSocket & { sessionId?: string }).sessionId = sessionId;
    sockets.add(socket);
    socket.send(JSON.stringify({ type: "session.snapshot", session } satisfies ServerMessage));
    socket.on("close", () => sockets.delete(socket));
  });

  await new Promise<void>((resolve) => {
    server.listen(port, host, () => resolve());
  });
  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;

  return {
    url: `http://${host}:${actualPort}`,
    port: actualPort,
    store,
    async close() {
      runner.dispose();
      for (const socket of sockets) socket.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function emptySession(cwd: string, model: string): SessionState {
  return {
    id: crypto.randomUUID(),
    title: "",
    cwd,
    model,
    createdAt: new Date().toISOString(),
    status: "idle",
    prompt: "",
    blocks: [],
    exitCode: null,
    cliSessionId: "",
    cliModel: "",
  };
}

function paramId(req: Request): string {
  const value = req.params.id;
  return Array.isArray(value) ? value[0] : value;
}

function fail(res: Response, status: number, message: string, code: string) {
  res.status(status).json({ message, code });
}
