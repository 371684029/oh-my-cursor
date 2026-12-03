import { computed, ref } from "vue";
import { defineStore } from "pinia";
import { blocksToView, type AgentEvent, type AttachmentMeta, type Block, type ChatMode, type ConfigResponse, type HealthResponse, type SessionResponse, type SessionSummary } from "@oh-my-cursor/protocol";
import { addKey, ApiError, createSession, deleteAttachment, getConfig, getHealth, getSession, listSessions, postMessage, putConfig, removeKey, stopSession, uploadAttachment } from "../api";

const STORAGE_KEY = "oh-my-cursor-session";

export const useSessionStore = defineStore("session", () => {
  const blocks = ref<Block[]>([]);
  const sessionId = ref<string | null>(sessionStorage.getItem(STORAGE_KEY));
  const status = ref<SessionResponse["status"]>("idle");
  const title = ref("未命名");
  const health = ref<HealthResponse | null>(null);
  const config = ref<ConfigResponse | null>(null);
  const settingsOpen = ref(false);
  const mode = ref<ChatMode>("agent");
  const pending = ref<AttachmentMeta[]>([]);
  const sessions = ref<SessionSummary[]>([]);
  let socket: WebSocket | null = null;

  const view = computed(() => blocksToView(blocks.value));
  const busy = computed(() => status.value === "running");
  const connection = computed(() => {
    if (!health.value) return "未连接";
    if (!health.value.keyConfigured) return "未配置密钥";
    return "已连接";
  });

  function remember(id: string | null): void {
    sessionId.value = id;
    if (id) sessionStorage.setItem(STORAGE_KEY, id);
    else sessionStorage.removeItem(STORAGE_KEY);
  }

  function applyStatus(next: SessionResponse["status"]): void {
    status.value = next;
  }

  function connect(id: string): void {
    socket?.close();
    const protocol = location.protocol === "https:" ? "wss" : "ws";
    const next = new WebSocket(`${protocol}://${location.host}/ws?sessionId=${encodeURIComponent(id)}`);
    socket = next;
    next.onmessage = (message) => {
      if (socket !== next) return;
      const frame = JSON.parse(String(message.data)) as {
        type: string;
        blocks?: Block[];
        event?: AgentEvent;
      };
      if (frame.type === "replay" && frame.blocks) {
        blocks.value = frame.blocks;
        const errored = frame.blocks.some((block) => block.kind === "event" && block.event.type === "session.error");
        const finished = frame.blocks.some((block) => block.kind === "event" && block.event.type === "session.finished");
        applyStatus(finished ? (errored ? "error" : "done") : "running");
        return;
      }
      if (frame.type !== "event" || !frame.event) return;
      blocks.value = [...blocks.value, { kind: "event", event: frame.event }];
      if (frame.event.type === "session.error") applyStatus("error");
      if (frame.event.type === "session.finished") {
        applyStatus(status.value === "error" || frame.event.exitCode !== 0 ? "error" : "done");
      }
    };
  }

  async function loadSessions(): Promise<void> {
    try {
      sessions.value = await listSessions();
    } catch {
      // 列表刷新失败时保留上一次的结果。
    }
  }

  async function refresh(): Promise<void> {
    try {
      health.value = await getHealth();
      config.value = await getConfig();
      await loadSessions();
    } catch {
      health.value = null;
    }
  }

  async function restore(): Promise<void> {
    if (!sessionId.value) return;
    try {
      const session = await getSession(sessionId.value);
      blocks.value = session.blocks;
      title.value = session.title || "未命名";
      applyStatus(session.status);
      if (session.status === "running") connect(session.id);
    } catch {
      clearLocal();
    }
  }

  function clearLocal(): void {
    socket?.close();
    socket = null;
    blocks.value = [];
    pending.value = [];
    mode.value = "agent";
    title.value = "未命名";
    applyStatus("idle");
    remember(null);
  }

  async function ensureSession(): Promise<string | null> {
    if (sessionId.value) return sessionId.value;
    const created = await createSession();
    remember(created.id);
    return created.id;
  }

  async function newChat(): Promise<void> {
    if (sessionId.value && status.value === "running") {
      try {
        await stopSession(sessionId.value);
      } catch {
        // 新对话仍然清掉当前页面。
      }
    }
    clearLocal();
    void loadSessions();
  }

  async function openSession(id: string): Promise<void> {
    const session = await getSession(id);
    socket?.close();
    socket = null;
    blocks.value = session.blocks;
    pending.value = [];
    title.value = session.title || "未命名";
    applyStatus(session.status);
    remember(session.id);
    if (session.status === "running") connect(session.id);
  }

  async function attach(file: File): Promise<void> {
    if (pending.value.length >= 8) throw new ApiError(400, "一次最多 8 个文件");
    const id = await ensureSession();
    if (!id) return;
    const meta = await uploadAttachment(id, file);
    pending.value = [...pending.value, meta];
  }

  async function detach(id: string): Promise<void> {
    pending.value = pending.value.filter((item) => item.id !== id);
    try {
      await deleteAttachment(id);
    } catch {
      // 芯片已经拿掉，发送时不会再带上。
    }
  }

  async function send(text: string, forcedMode?: ChatMode): Promise<boolean> {
    const trimmed = text.trim();
    const nextMode = forcedMode ?? mode.value;
    const attached = [...pending.value];
    if (busy.value) return false;
    if (!trimmed && nextMode !== "review" && attached.length === 0) return false;
    try {
      const id = await ensureSession();
      if (!id) return false;
      const shown = trimmed || (nextMode === "review" ? "代码审查" : attached[0]?.name || "未命名");
      if (title.value === "未命名") title.value = shown.replace(/\s+/g, " ").slice(0, 24) || "未命名";
      blocks.value = [...blocks.value, { kind: "user", text: shown, mode: nextMode, attachments: attached }];
      pending.value = [];
      if (forcedMode) mode.value = forcedMode;
      applyStatus("running");
      await postMessage(id, { text: trimmed, mode: nextMode, attachmentIds: attached.map((item) => item.id) });
      connect(id);
      void loadSessions();
      return true;
    } catch (error) {
      const message = error instanceof ApiError ? error.message : "请求失败";
      blocks.value = [...blocks.value, { kind: "event", event: { type: "session.error", message } }];
      applyStatus("error");
      return false;
    }
  }

  async function stop(): Promise<void> {
    if (!sessionId.value) return;
    await stopSession(sessionId.value);
  }

  async function saveConfig(input: { workspaceRoot: string; model: string; cursorBin: string }): Promise<void> {
    config.value = await putConfig(input);
    await refresh();
  }

  async function saveKey(token: string): Promise<void> {
    await addKey(token);
    await refresh();
  }

  async function deleteKey(id: string): Promise<void> {
    await removeKey(id);
    await refresh();
  }

  return {
    blocks,
    view,
    sessionId,
    status,
    title,
    health,
    config,
    settingsOpen,
    mode,
    pending,
    sessions,
    busy,
    connection,
    refresh,
    restore,
    newChat,
    openSession,
    attach,
    detach,
    send,
    stop,
    saveConfig,
    saveKey,
    deleteKey,
  };
});
