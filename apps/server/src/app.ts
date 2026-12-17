import fs from "node:fs";
import path from "node:path";
import { createServer, type Server } from "node:http";
import express, { type NextFunction, type Request, type Response } from "express";
import { WebSocketServer, type WebSocket } from "ws";
import { terminalBodySchema, type LogEntry } from "@oh-my-cursor/protocol";
import { attachmentStore } from "./attachments.js";
import { feishuBody, postFeishu, wantsFeishu } from "./feishu.js";
import { KeyPool } from "./keys.js";
import { notifyStore } from "./notifyStore.js";
import { planStore } from "./plans.js";
import { providerStore } from "./provider.js";
import { PtyManager, type PtySession } from "./ptyManager.js";
import { redact } from "./redact.js";
import { createConfigRouter } from "./routes/configRoutes.js";
import { createQuotaRouter } from "./routes/quotaRoutes.js";
import { createSessionRouter } from "./routes/sessionRoutes.js";
import type { JetHubClient } from "./jetHubClient.js";
import { createQuotaService } from "./quotas.js";
import type { SpawnFn, SpawnRecord } from "./runner.js";
import { hostAndOriginGuard, isAllowedHost, isAllowedOrigin } from "./security.js";
import { SessionRunner } from "./sessionRunner.js";
import { configStore, defaultHome, logStore, sessionStore, validateWorkspace } from "./store.js";
import { startWorkspaceCommand, type StreamingCommandHandle } from "./terminal.js";

export interface AppOptions {
  home?: string;
  spawnImpl?: SpawnFn;
  webRoot?: string;
  disablePty?: boolean;
  jetHub?: JetHubClient;
  feishuFetch?: typeof fetch;
}

export interface RunningApp {
  server: Server;
  spawns: SpawnRecord[];
  close: () => Promise<void>;
}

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
  const notify = notifyStore(home);
  const attachments = attachmentStore(home);
  const plans = planStore(home);

  // Reset any stale running states left over from an ungraceful gateway shutdown.
  sessions.recoverRunning();
  plans.recoverRunning();

  const app = express();
  const server = createServer(app);
  const sessionSockets = new WebSocketServer({ noServer: true });
  const terminalSockets = new WebSocketServer({ noServer: true });
  const clients = new Map<string, Set<WebSocket>>();
  const activeTerminals = new Set<StreamingCommandHandle>();
  const ptyManager = new PtyManager();
  const spawns: SpawnRecord[] = [];

  app.use(express.json({ limit: "1mb" }));

  const secrets = () => [...pool.secrets(), ...providers.secrets(), ...notify.secrets()];

  function stamp(entry: Omit<LogEntry, "time">): LogEntry {
    return { time: new Date().toISOString(), ...redact(entry, secrets()) };
  }

  function broadcast(sessionId: string, payload: unknown): void {
    const message = JSON.stringify(payload);
    for (const socket of clients.get(sessionId) ?? []) {
      if (socket.readyState === socket.OPEN) socket.send(message);
    }
  }

  const runner = new SessionRunner({
    configs,
    sessions,
    logs,
    pool,
    providers,
    plans,
    spawns,
    spawnImpl: options.spawnImpl,
    secrets,
    stamp,
    broadcast,
    onTurnEnd(turn) {
      const stored = notify.read();
      if (!wantsFeishu(stored.level, turn, stored.webhook)) return;
      void postFeishu({
        webhook: stored.webhook,
        secret: stored.secret,
        text: feishuBody(turn.title, turn),
        fetchImpl: options.feishuFetch,
      }).catch(() => {
        logs.append(turn.sessionId, stamp({ kind: "error", summary: "飞书通知失败", raw: {} }));
      });
    },
  });

  const quotas = createQuotaService({ home, configs, jetHub: options.jetHub });

  app.use("/api", hostAndOriginGuard);
  app.use("/api", createConfigRouter({ configs, pool, providers, notify, runner, secrets }));
  app.use("/api", createQuotaRouter({ quotas }));
  app.use("/api", createSessionRouter({ home, configs, sessions, logs, attachments, plans, runner, secrets, stamp }));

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

  server.on("upgrade", (request, socket, head) => {
    if (!isAllowedHost(request) || !isAllowedOrigin(request)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const url = new URL(request.url ?? "", "http://127.0.0.1");
    if (url.pathname === "/ws") {
      sessionSockets.handleUpgrade(request, socket, head, (ws) => {
        sessionSockets.emit("connection", ws, request);
      });
      return;
    }
    if (url.pathname === "/ws/terminal") {
      terminalSockets.handleUpgrade(request, socket, head, (ws) => {
        terminalSockets.emit("connection", ws, request);
      });
      return;
    }
    socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
    socket.destroy();
  });

  sessionSockets.on("connection", (socket, request) => {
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
    socket.send(
      JSON.stringify({ type: "replay", status: session.status, blocks: redact(session.blocks, secrets()) }),
    );
    socket.on("close", () => {
      group.delete(socket);
      if (group.size === 0) clients.delete(sessionId);
    });
  });

  terminalSockets.on("connection", (socket) => {
    let activeStream: StreamingCommandHandle | null = null;
    let activePty: PtySession | null = null;
    let openingPty = false;

    const sendFrame = (payload: unknown): void => {
      if (socket.readyState === socket.OPEN) {
        socket.send(JSON.stringify(payload));
      }
    };

    const cleanup = (): void => {
      if (activeStream) {
        activeStream.kill();
        activeTerminals.delete(activeStream);
        activeStream = null;
      }
      if (activePty) {
        activePty.kill();
        activePty = null;
      }
    };

    socket.on("message", (raw) => {
      let frame: { type?: string; command?: unknown; data?: unknown; cols?: unknown; rows?: unknown } | null = null;
      try {
        frame = JSON.parse(String(raw)) as {
          type?: string;
          command?: unknown;
          data?: unknown;
          cols?: unknown;
          rows?: unknown;
        };
      } catch {
        sendFrame({ type: "error", message: "请求格式无效" });
        return;
      }

      if (frame?.type === "open") {
        if (activePty || openingPty) return;
        const workspace = validateWorkspace(configs.read().workspaceRoot);
        if (!workspace) {
          sendFrame({ type: "error", message: "仓库路径无效" });
          return;
        }
        openingPty = true;
        const cols = typeof frame.cols === "number" ? frame.cols : undefined;
        const rows = typeof frame.rows === "number" ? frame.rows : undefined;
        void ptyManager
          .open(
            workspace,
            { cols, rows, disablePty: options.disablePty },
            {
              onData(chunk) {
                sendFrame({ type: "chunk", data: redact(chunk, secrets()) });
              },
              onExit(exitCode) {
                activePty = null;
                sendFrame({ type: "exit", exitCode });
              },
            },
          )
          .then((opened) => {
            openingPty = false;
            if (socket.readyState !== socket.OPEN) {
              if (opened.ok) opened.session.kill();
              return;
            }
            if (!opened.ok) {
              if (opened.reason === "limit") {
                sendFrame({ type: "error", message: opened.message });
              } else {
                sendFrame({ type: "ready", mode: "stream", reason: opened.message });
              }
              return;
            }
            activePty = opened.session;
            sendFrame({ type: "ready", mode: "pty" });
          });
        return;
      }

      if (frame?.type === "input") {
        if (activePty && typeof frame.data === "string" && frame.data.length > 0) {
          activePty.write(frame.data.slice(0, 16_384));
        }
        return;
      }

      if (frame?.type === "resize") {
        if (activePty && typeof frame.cols === "number" && typeof frame.rows === "number") {
          activePty.resize(frame.cols, frame.rows);
        }
        return;
      }

      if (frame?.type === "stop") {
        if (activePty) {
          activePty.signalInterrupt();
        } else {
          activeStream?.kill();
        }
        return;
      }

      if (frame?.type !== "run") return;
      if (activeStream) {
        sendFrame({ type: "error", message: "当前终端已有命令在运行" });
        return;
      }
      const parsed = terminalBodySchema.safeParse({ command: frame.command });
      if (!parsed.success) {
        sendFrame({ type: "error", message: parsed.error.issues[0]?.message ?? "请输入命令" });
        return;
      }
      const workspace = validateWorkspace(configs.read().workspaceRoot);
      if (!workspace) {
        sendFrame({ type: "error", message: "仓库路径无效" });
        return;
      }
      const handle = startWorkspaceCommand(workspace, parsed.data.command, {
        onChunk(data) {
          sendFrame({ type: "chunk", data: redact(data, secrets()) });
        },
        onExit({ exitCode, timedOut, stopped }) {
          if (activeStream === handle) activeStream = null;
          activeTerminals.delete(handle);
          sendFrame({ type: "exit", exitCode, timedOut, stopped });
        },
      });
      activeStream = handle;
      activeTerminals.add(handle);
    });

    socket.on("close", cleanup);
  });

  return {
    server,
    spawns,
    async close() {
      runner.closeAll();
      ptyManager.closeAll();
      for (const handle of activeTerminals) {
        handle.kill();
      }
      activeTerminals.clear();
      sessions.flushAll();
      logs.flush();
      for (const group of clients.values()) {
        for (const ws of group) ws.terminate();
      }
      clients.clear();
      await new Promise<void>((resolve) => {
        sessionSockets.close();
        terminalSockets.close();
        server.close(() => resolve());
      });
    },
  };
}
