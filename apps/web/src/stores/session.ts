import {
  messages,
  type ChatBlock,
  type HealthStatus,
  type LogLine,
  type LogRun,
  type ServerMessage,
  type SessionState,
} from "@oh-my-cursor/protocol";
import { defineStore } from "pinia";
import { request } from "../api";

const STORAGE_KEY = "oh-my-cursor-session-id";

let socket: WebSocket | null = null;
let socketSessionId = "";
let snapshotWait: (() => void) | null = null;

export const useSessionStore = defineStore("session", {
  state: () => ({
    health: null as HealthStatus | null,
    online: false,
    workspaceRoot: "",
    model: "",
    session: null as SessionState | null,
    logs: [] as LogRun[],
    logLines: [] as LogLine[],
    selectedLogId: "",
    settingsOpen: false,
    settingsError: "",
    composerError: "",
    sending: false,
    socketReady: false,
  }),
  getters: {
    connectionLabel(state): string {
      if (!state.online) return "未连接";
      if (state.health && !state.health.keyConfigured) return "未配置密钥";
      return "已连接";
    },
    oneShotLocked(state): boolean {
      return Boolean(state.session && (state.session.prompt || state.session.status !== "idle"));
    },
    running(state): boolean {
      return state.session?.status === "running";
    },
    title(state): string {
      return state.session?.title || "新对话";
    },
  },
  actions: {
    async boot() {
      await Promise.all([this.refreshHealth(), this.loadConfig()]);
      await this.restore();
    },
    async refreshHealth() {
      try {
        this.health = await request<HealthStatus>("/api/health");
        this.online = true;
      } catch {
        this.online = false;
      }
    },
    async loadConfig() {
      try {
        const config = await request<{ workspaceRoot: string; model: string }>("/api/config");
        this.workspaceRoot = config.workspaceRoot;
        this.model = config.model;
        this.online = true;
      } catch {
        this.online = false;
      }
    },
    async saveConfig(workspaceRoot: string, model: string) {
      try {
        const config = await request<{ workspaceRoot: string; model: string }>("/api/config", {
          method: "PUT",
          body: { workspaceRoot, model },
        });
        this.workspaceRoot = config.workspaceRoot;
        this.model = config.model;
        this.settingsError = "";
        this.settingsOpen = false;
        await this.refreshHealth();
      } catch (error) {
        this.settingsError = error instanceof Error ? error.message : "仓库路径无效";
      }
    },
    async restore() {
      const id = localStorage.getItem(STORAGE_KEY);
      if (!id) return;
      try {
        this.session = await request<SessionState>(`/api/sessions/${id}`);
        if (this.session.status === "running") await this.connectAndWait(id);
      } catch {
        localStorage.removeItem(STORAGE_KEY);
        this.session = null;
      }
    },
    newChat() {
      if (this.running) return;
      this.disconnect();
      this.session = null;
      this.composerError = "";
      localStorage.removeItem(STORAGE_KEY);
    },
    async send(text: string) {
      const trimmed = text.trim();
      if (!trimmed || this.sending || this.oneShotLocked) return;
      this.sending = true;
      this.composerError = "";
      try {
        if (!this.session) {
          this.session = await request<SessionState>("/api/sessions", { method: "POST" });
          localStorage.setItem(STORAGE_KEY, this.session.id);
        }
        await this.connectAndWait(this.session.id);
        this.session.blocks.push({ kind: "user", text: trimmed });
        this.session.prompt = trimmed;
        this.session.status = "running";
        this.session.title = titleFrom(trimmed);
        await request(`/api/sessions/${this.session.id}/messages`, {
          method: "POST",
          body: { text: trimmed },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : messages.spawnFailed;
        this.composerError = message;
        if (this.session?.status === "running" && this.session.blocks.at(-1)?.kind === "user") {
          this.session.blocks.pop();
          this.session.prompt = "";
          this.session.status = "idle";
          this.session.title = "";
        }
      } finally {
        this.sending = false;
      }
    },
    async stop() {
      if (!this.session || !this.running) return;
      try {
        await request(`/api/sessions/${this.session.id}/stop`, { method: "POST" });
      } catch (error) {
        this.composerError = error instanceof Error ? error.message : messages.spawnFailed;
      }
    },
    async connectAndWait(sessionId: string) {
      if (socket && socket.readyState === WebSocket.OPEN && socketSessionId === sessionId && this.socketReady) {
        return;
      }
      this.disconnect();
      this.socketReady = false;
      const protocol = location.protocol === "https:" ? "wss" : "ws";
      const ws = new WebSocket(`${protocol}://${location.host}/ws?sessionId=${encodeURIComponent(sessionId)}`);
      socket = ws;
      socketSessionId = sessionId;
      let sawSnapshot = false;
      ws.onmessage = (event) => {
        const message = JSON.parse(String(event.data)) as ServerMessage;
        if (message.type === "session.snapshot") sawSnapshot = true;
        this.onServerMessage(message);
      };
      ws.onclose = () => {
        if (socket === ws) this.socketReady = false;
      };
      if (sawSnapshot) return;
      await new Promise<void>((resolve, reject) => {
        if (sawSnapshot || this.socketReady) {
          resolve();
          return;
        }
        const timer = window.setTimeout(() => reject(new Error("未连接")), 5000);
        snapshotWait = () => {
          window.clearTimeout(timer);
          resolve();
        };
        ws.onerror = () => {
          window.clearTimeout(timer);
          reject(new Error("未连接"));
        };
      });
    },
    onServerMessage(message: ServerMessage) {
      if (message.type === "session.snapshot") {
        const localRunning = this.session?.status === "running" && message.session.status === "idle";
        if (!localRunning) this.session = message.session;
        this.socketReady = true;
        snapshotWait?.();
        snapshotWait = null;
        return;
      }
      if (!this.socketReady || !this.session) return;
      this.apply(message);
    },
    apply(message: ServerMessage) {
      const session = this.session;
      if (!session || message.type === "session.snapshot" || message.type === "log.line") return;
      if (message.type === "assistant.delta") {
        const last = session.blocks[session.blocks.length - 1];
        if (last?.kind === "assistant") last.text += message.text;
        else session.blocks.push({ kind: "assistant", text: message.text });
        return;
      }
      if (message.type === "tool.started") {
        session.blocks.push({
          kind: "tool",
          id: message.toolCallId,
          name: message.name,
          status: "running",
          output: "",
        });
        return;
      }
      if (message.type === "tool.output") {
        const tool = findTool(session.blocks, message.toolCallId);
        if (tool) tool.output += message.chunk;
        return;
      }
      if (message.type === "tool.finished") {
        const tool = findTool(session.blocks, message.toolCallId);
        if (tool) tool.status = "finished";
        return;
      }
      if (message.type === "file.changed") {
        session.blocks.push({ kind: "file", path: message.path, op: message.op });
        return;
      }
      if (message.type === "session.error") {
        session.blocks.push({ kind: "error", text: message.message });
        session.status = "error";
        return;
      }
      if (message.type === "session.finished") {
        session.exitCode = message.exitCode;
        if (session.status === "running") {
          session.status = message.exitCode === 0 ? "finished" : "error";
        }
        void this.reloadSession();
      }
    },
    async reloadSession() {
      if (!this.session) return;
      try {
        this.session = await request<SessionState>(`/api/sessions/${this.session.id}`);
      } catch {
        /* 保留已经显示的内容 */
      }
    },
    disconnect() {
      socket?.close();
      socket = null;
      socketSessionId = "";
      this.socketReady = false;
      snapshotWait = null;
    },
    async loadLogs() {
      this.logs = await request<LogRun[]>("/api/logs");
    },
    async openLog(id: string) {
      this.selectedLogId = id;
      this.logLines = await request<LogLine[]>(`/api/logs/${id}`);
    },
    async refreshOpenLog() {
      if (!this.selectedLogId) return;
      this.logLines = await request<LogLine[]>(`/api/logs/${this.selectedLogId}`);
    },
  },
});

function findTool(blocks: ChatBlock[], id: string) {
  return blocks.find((block) => block.kind === "tool" && block.id === id) as
    | Extract<ChatBlock, { kind: "tool" }>
    | undefined;
}

function titleFrom(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 20 ? `${flat.slice(0, 20)}…` : flat || "新对话";
}
