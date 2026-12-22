import { reactive, ref } from "vue";
import {
  DEFAULT_SHELL_COLLAB_CONFIG,
  type ComposerResponse,
  type RunSummary,
  type ShellCollabConfig,
  type ShellWsFrame,
} from "@oh-my-cursor/protocol";
import { getCollabConfig } from "../api";

const CLIENT_ID = `web-${Math.random().toString(36).slice(2, 10)}`;

export const shellClientId = CLIENT_ID;
export const collabConfigState = ref<ShellCollabConfig>({ ...DEFAULT_SHELL_COLLAB_CONFIG });
export const apiComposerMap = reactive<Record<string, ComposerResponse>>({});
export const latestRunBySession = reactive<Record<string, RunSummary>>({});
export const pendingFocusNotice = ref<{ sessionId: string; title: string } | null>(null);
export const shellWsConnected = ref(false);

type ComposerListener = (composer: ComposerResponse, delta?: string) => void;
const composerListeners = new Set<ComposerListener>();

export function onRemoteComposerUpdate(listener: ComposerListener): () => void {
  composerListeners.add(listener);
  return () => {
    composerListeners.delete(listener);
  };
}

let socket: WebSocket | null = null;
let reconnectTimer = 0;
let reconnectDelay = 1000;
let refCount = 0;

export async function refreshCollabConfig(): Promise<ShellCollabConfig> {
  try {
    collabConfigState.value = await getCollabConfig();
  } catch {
    // Keep last known config when offline.
  }
  return collabConfigState.value;
}

export function clearPendingFocusNotice(): void {
  pendingFocusNotice.value = null;
}

export function startShellSocket(handlers: {
  onSessionCreated: () => void;
  onSessionFocus: (sessionId: string) => void;
  getSessionTitle: (sessionId: string) => string;
  isPinned: () => boolean;
}): () => void {
  refCount += 1;

  const connect = (): void => {
    window.clearTimeout(reconnectTimer);
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
    const protocol = location.protocol === "https:" ? "wss" : "ws";
    const next = new WebSocket(`${protocol}://${location.host}/ws/shell`);
    socket = next;

    next.onopen = () => {
      reconnectDelay = 1000;
      shellWsConnected.value = true;
    };

    next.onclose = () => {
      if (socket !== next) return;
      shellWsConnected.value = false;
      socket = null;
      if (refCount <= 0) return;
      reconnectTimer = window.setTimeout(() => {
        reconnectDelay = Math.min(reconnectDelay * 2, 15_000);
        connect();
      }, reconnectDelay);
    };

    next.onmessage = (event) => {
      if (socket !== next) return;
      let frame: ShellWsFrame;
      try {
        frame = JSON.parse(String(event.data)) as ShellWsFrame;
      } catch {
        return;
      }
      if (!frame || typeof frame !== "object") return;
      if (frame.type === "session.created") {
        handlers.onSessionCreated();
        return;
      }
      if (frame.type === "session.focus") {
        handlers.onSessionCreated();
        if (collabConfigState.value.followFocus && !handlers.isPinned()) {
          pendingFocusNotice.value = null;
          handlers.onSessionFocus(frame.sessionId);
        } else {
          pendingFocusNotice.value = {
            sessionId: frame.sessionId,
            title: handlers.getSessionTitle(frame.sessionId) || "新会话",
          };
        }
        return;
      }
      if (frame.type === "composer.updated") {
        apiComposerMap[frame.composer.sessionId] = frame.composer;
        if (frame.originClientId === CLIENT_ID) return;
        for (const listener of composerListeners) {
          listener(frame.composer, frame.delta);
        }
        return;
      }
      if (frame.type === "run.updated") {
        latestRunBySession[frame.run.sessionId] = frame.run;
        if (frame.run.state === "completed" || frame.run.state === "failed" || frame.run.state === "canceled" || frame.run.state === "input_required") {
          handlers.onSessionCreated();
        }
      }
    };
  };

  void refreshCollabConfig();
  connect();

  return () => {
    refCount = Math.max(0, refCount - 1);
    if (refCount === 0) {
      window.clearTimeout(reconnectTimer);
      socket?.close();
      socket = null;
      shellWsConnected.value = false;
    }
  };
}
