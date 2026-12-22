import { computed, ref } from "vue";
import { defineStore } from "pinia";
import {
  blocksToView,
  contextLimit,
  formatContextShare,
  formatTokenCount,
  formatWindow,
  formatUsageBrief,
  type AgentEvent,
  type AgentId,
  type AttachmentMeta,
  type Block,
  type ChatMode,
  type ConfigResponse,
  type HealthResponse,
  type SessionResponse,
  type SessionStatus,
  type SessionSummary,
  type TokenUsage,
} from "@oh-my-cursor/protocol";
import { statusAfterReplay } from "../replayStatus";
import { appendEventBlock } from "../sessionBlocks";
import {
  addKey,
  ApiError,
  createSession,
  deleteAttachment,
  deleteSession,
  getConfig,
  getHealth,
  getSession,
  listSessions,
  patchSessionTitle,
  postMessage,
  putConfig,
  removeKey,
  selectAgent as selectAgentApi,
  stopSession,
  uploadAttachment,
} from "../api";
import { deriveConnectionState } from "../connection";
import { downloadSessionJson, transcriptFromBlocks } from "../transcript";

const STORAGE_KEY = "oh-my-cursor-session";

export const useSessionStore = defineStore("session", () => {
  const blocks = ref<Block[]>([]);
  const sessionId = ref<string | null>(sessionStorage.getItem(STORAGE_KEY));
  const status = ref<SessionResponse["status"]>("idle");
  const title = ref("未命名");
  const health = ref<HealthResponse | null>(null);
  const config = ref<ConfigResponse | null>(null);
  const mode = ref<ChatMode>("agent");
  const pending = ref<AttachmentMeta[]>([]);
  const sessions = ref<SessionSummary[]>([]);
  const wsNotice = ref("");
  const usageTotals = ref<TokenUsage | null>(null);
  const lastUsage = ref<TokenUsage | null>(null);
  const contextWindow = ref<{ used: number; size: number } | null>(null);
  let socket: WebSocket | null = null;
  let reconnectTimer = 0;
  let reconnectDelay = 1000;

  const view = computed(() => blocksToView(blocks.value));
  const busy = computed(() => status.value === "running");
  const connectionState = computed(() => deriveConnectionState(health.value));
  const connection = computed(() => connectionState.value.label);
  const connectionLive = computed(() => connectionState.value.live);
  const connectionTitle = computed(() => connectionState.value.title);

  function remember(id: string | null): void {
    sessionId.value = id;
    if (id) sessionStorage.setItem(STORAGE_KEY, id);
    else sessionStorage.removeItem(STORAGE_KEY);
  }

  function applyStatus(next: SessionResponse["status"]): void {
    status.value = next;
  }

  function applyBlocks(nextBlocks: Block[]): void {
    blocks.value = nextBlocks;
    const usageBlock = [...nextBlocks].reverse().find((block) => block.kind === "event" && block.event.type === "usage.reported");
    if (usageBlock && usageBlock.kind === "event" && usageBlock.event.type === "usage.reported") {
      usageTotals.value = usageBlock.event.totals;
      lastUsage.value = usageBlock.event.turn;
    }
    const contextBlock = [...nextBlocks].reverse().find((block) => block.kind === "event" && block.event.type === "context.reported");
    contextWindow.value =
      contextBlock && contextBlock.kind === "event" && contextBlock.event.type === "context.reported"
        ? { used: contextBlock.event.used, size: contextBlock.event.size }
        : null;
  }

  function scheduleReconnect(id: string): void {
    window.clearTimeout(reconnectTimer);
    if (sessionId.value !== id) return;
    wsNotice.value = "连接已断开，正在重连…";
    reconnectTimer = window.setTimeout(() => {
      reconnectDelay = Math.min(reconnectDelay * 2, 30_000);
      void getSession(id)
        .then((session) => {
          applyBlocks(session.blocks);
          usageTotals.value = session.usageTotals ?? null;
          lastUsage.value = session.lastUsage ?? null;
          connect(id);
        })
        .catch(() => connect(id));
    }, reconnectDelay);
  }

  function connect(id: string): void {
    window.clearTimeout(reconnectTimer);
    socket?.close();
    const protocol = location.protocol === "https:" ? "wss" : "ws";
    const next = new WebSocket(`${protocol}://${location.host}/ws?sessionId=${encodeURIComponent(id)}`);
    socket = next;
    next.onopen = () => {
      reconnectDelay = 1000;
      wsNotice.value = "";
    };
    next.onclose = () => {
      if (socket !== next) return;
      if (sessionId.value !== id || status.value !== "running") return;
      scheduleReconnect(id);
    };
    next.onmessage = (message) => {
      if (socket !== next) return;
      let frame: {
        type?: string;
        status?: SessionStatus;
        blocks?: Block[];
        event?: AgentEvent;
      };
      try {
        frame = JSON.parse(String(message.data)) as typeof frame;
      } catch {
        return;
      }
      if (!frame || typeof frame !== "object") return;
      if (frame.type === "replay" && frame.blocks) {
        applyBlocks(frame.blocks);
        applyStatus(statusAfterReplay(frame.blocks, frame.status));
        return;
      }
      if (frame.type !== "event" || !frame.event) return;
      blocks.value = appendEventBlock(blocks.value, frame.event);
      if (frame.event.type === "usage.reported") {
        usageTotals.value = frame.event.totals;
        lastUsage.value = frame.event.turn;
      }
      if (frame.event.type === "context.reported") {
        contextWindow.value = { used: frame.event.used, size: frame.event.size };
      }
      if (frame.event.type === "session.error") applyStatus("error");
      if (frame.event.type === "session.finished") {
        applyStatus(status.value === "error" || frame.event.exitCode !== 0 ? "error" : "done");
        void loadSessions();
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

  async function refreshHealth(): Promise<void> {
    try {
      health.value = await getHealth();
    } catch {
      health.value = null;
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
      applyBlocks(session.blocks);
      title.value = session.title || "未命名";
      usageTotals.value = session.usageTotals ?? null;
      lastUsage.value = session.lastUsage ?? null;
      applyStatus(session.status);
      if (session.status === "running") connect(session.id);
    } catch {
      clearLocal();
    }
  }

  function clearLocal(): void {
    window.clearTimeout(reconnectTimer);
    socket?.close();
    socket = null;
    blocks.value = [];
    pending.value = [];
    mode.value = "agent";
    title.value = "未命名";
    usageTotals.value = null;
    lastUsage.value = null;
    contextWindow.value = null;
    wsNotice.value = "";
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

  async function openSession(id: string): Promise<string | null> {
    const session = await getSession(id);
    window.clearTimeout(reconnectTimer);
    socket?.close();
    socket = null;
    pending.value = [];
    applyBlocks(session.blocks);
    title.value = session.title || "未命名";
    usageTotals.value = session.usageTotals ?? null;
    lastUsage.value = session.lastUsage ?? null;
    applyStatus(session.status);
    remember(session.id);
    if (session.status === "running") connect(session.id);
    return null;
  }

  async function removeSession(id: string): Promise<void> {
    await deleteSession(id);
    if (sessionId.value === id) clearLocal();
    await loadSessions();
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
      if (title.value === "未命名") title.value = shown.replace(/\s+/g, " ").slice(0, 40) || "未命名";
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

  async function saveConfig(input: {
    workspaceRoot: string;
    model: string;
    cursorBin: string;
    agentId?: ConfigResponse["agentId"];
  }): Promise<void> {
    config.value = await putConfig(input);
    await refresh();
  }

  async function selectAgent(agentId: AgentId): Promise<void> {
    config.value = await selectAgentApi(agentId);
    await refreshHealth();
  }

  async function saveKey(token: string): Promise<void> {
    await addKey(token);
    await refresh();
  }

  async function deleteKey(id: string): Promise<void> {
    await removeKey(id);
    await refresh();
  }

  async function renameSession(id: string, next: string): Promise<void> {
    const trimmed = next.trim();
    if (!trimmed) return;
    const summary = await patchSessionTitle(id, trimmed);
    if (sessionId.value === id) title.value = summary.title || trimmed;
    await loadSessions();
  }

  async function renameTitle(next: string): Promise<void> {
    if (!sessionId.value) return;
    await renameSession(sessionId.value, next);
  }

  const usageLine = computed(() => {
    const parts: string[] = [];
    if (usageTotals.value) parts.push(`用量 ${formatUsageBrief(usageTotals.value)}`);
    const reported = contextWindow.value ? formatWindow(contextWindow.value.used, contextWindow.value.size) : null;
    if (reported) {
      parts.push(reported.label);
    } else {
      const input = lastUsage.value?.inputTokens ?? 0;
      const limit = contextLimit("");
      const share = formatContextShare("", input);
      if (limit && input > 0 && share) {
        const size = limit % 10_000 === 0 ? `${limit / 10_000}万` : formatTokenCount(limit);
        parts.push(`窗口 ${formatTokenCount(input)} / ${size}（${share}，近似）`);
      }
    }
    return parts.join(" · ");
  });
  const usagePercent = computed<number | null>(() => {
    const reported = contextWindow.value ? formatWindow(contextWindow.value.used, contextWindow.value.size) : null;
    if (reported) return reported.percent;
    const input = lastUsage.value?.inputTokens ?? 0;
    const limit = contextLimit("");
    if (!limit || input <= 0) return null;
    return Math.min(100, Math.max(1, Math.round((input / limit) * 100)));
  });
  const othersRunning = computed(
    () => sessions.value.filter((item) => item.status === "running" && item.id !== sessionId.value).length,
  );

  return {
    blocks,
    view,
    sessionId,
    status,
    title,
    health,
    config,
    mode,
    pending,
    sessions,
    wsNotice,
    usageTotals,
    usageLine,
    usagePercent,
    othersRunning,
    busy,
    connection,
    connectionLive,
    connectionTitle,
    refresh,
    refreshHealth,
    loadSessions,
    restore,
    newChat,
    openSession,
    removeSession,
    attach,
    detach,
    send,
    stop,
    saveConfig,
    selectAgent,
    saveKey,
    deleteKey,
    renameTitle,
    renameSession,
  };
});
