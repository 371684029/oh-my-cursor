export interface TerminalFrame {
  type?: string;
  mode?: string;
  reason?: string;
  data?: string;
  exitCode?: number;
  timedOut?: boolean;
  stopped?: boolean;
  message?: string;
}

export interface TerminalConnection {
  send(payload: unknown): void;
  close(): void;
  readonly isOpen: boolean;
}

export function terminalWsUrl(): string {
  const protocol = location.protocol === "https:" ? "wss" : "ws";
  return `${protocol}://${location.host}/ws/terminal`;
}

export function parseTerminalFrame(raw: string): TerminalFrame | null {
  try {
    const frame = JSON.parse(raw) as TerminalFrame;
    if (!frame || typeof frame !== "object" || Array.isArray(frame)) return null;
    return frame;
  } catch {
    return null;
  }
}

export function openTerminalSocket(handlers: {
  onOpen: () => void;
  onFrame: (frame: TerminalFrame) => void;
  onError: () => void;
  onClose: () => void;
}): TerminalConnection {
  const ws = new WebSocket(terminalWsUrl());
  const send = (payload: unknown): void => {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
  };
  ws.onopen = () => handlers.onOpen();
  ws.onmessage = (event) => {
    const frame = parseTerminalFrame(String(event.data));
    if (frame) handlers.onFrame(frame);
  };
  ws.onerror = () => handlers.onError();
  ws.onclose = () => handlers.onClose();
  return {
    send,
    close() {
      try {
        ws.close();
      } catch {
        // Ignore close errors on already-closed sockets.
      }
    },
    get isOpen() {
      return ws.readyState === WebSocket.OPEN;
    },
  };
}
