import { computed, ref } from "vue";
import { defineStore } from "pinia";
import { blocksToView, type AgentEvent, type Block, type ConfigResponse, type HealthResponse, type SessionResponse } from "@oh-my-cursor/protocol";
import { addKey, ApiError, createSession, getConfig, getHealth, getSession, postMessage, putConfig, removeKey, stopSession } from "../api";

const STORAGE_KEY = "oh-my-cursor-session";

export const useSessionStore = defineStore("session", () => {
  const blocks = ref<Block[]>([]);
  const sessionId = ref<string | null>(sessionStorage.getItem(STORAGE_KEY));
  const status = ref<SessionResponse["status"]>("idle");
  const title = ref("未命名");
  const health = ref<HealthResponse | null>(null);
  const config = ref<ConfigResponse | null>(null);
  const settingsOpen = ref(false);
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

  async function refresh(): Promise<void> {
    try {
      health.value = await getHealth();
      config.value = await getConfig();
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
    title.value = "未命名";
    applyStatus("idle");
    remember(null);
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
  }

  async function send(text: string): Promise<boolean> {
    const trimmed = text.trim();
    if (!trimmed || busy.value) return false;
    try {
      if (!sessionId.value) {
        const created = await createSession();
        remember(created.id);
      }
      const id = sessionId.value;
      if (!id) return false;
      if (title.value === "未命名") title.value = trimmed.replace(/\s+/g, " ").slice(0, 24) || "未命名";
      blocks.value = [...blocks.value, { kind: "user", text: trimmed }];
      applyStatus("running");
      await postMessage(id, trimmed);
      connect(id);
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
    busy,
    connection,
    refresh,
    restore,
    newChat,
    send,
    stop,
    saveConfig,
    saveKey,
    deleteKey,
  };
});
