import type { FitAddon } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { ApiError, runTerminal } from "../api";
import { openTerminalSocket, type TerminalConnection } from "../terminalSocket";

export interface Entry {
  command: string;
  output: string;
  exitCode: number | null;
  stopped?: boolean;
}

export type TermMode = "connecting" | "pty" | "stream" | "exited";

export interface Term {
  id: number;
  title: string;
  mode: TermMode;
  notice: string;
  draft: string;
  busy: boolean;
  entries: Entry[];
}

interface PtyRuntime {
  term: Terminal;
  fit: FitAddon;
  observer: ResizeObserver;
}

function createTerm(id: number): Term {
  return {
    id,
    title: `终端 ${id}`,
    mode: "connecting",
    notice: "",
    draft: "",
    busy: false,
    entries: [],
  };
}

export function useTerminalTabs() {
  let seq = 1;
  const terms = ref<Term[]>([createTerm(1)]);
  const activeId = ref(1);
  const pane = ref<HTMLElement | null>(null);
  const autoFollow = ref(true);
  const sockets = new Map<number, TerminalConnection>();
  const containers = new Map<number, HTMLElement>();
  const runtimes = new Map<number, PtyRuntime>();
  const active = computed(() => terms.value.find((term) => term.id === activeId.value) ?? terms.value[0]);

  function setContainerRef(id: number, el: unknown): void {
    if (el instanceof HTMLElement) containers.set(id, el);
    else containers.delete(id);
  }

  function onScreenScroll(): void {
    const el = pane.value;
    if (!el) return;
    autoFollow.value = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }

  function closeSocket(id: number): void {
    const socket = sockets.get(id);
    if (!socket) return;
    sockets.delete(id);
    socket.close();
  }

  function disposePtyRuntime(id: number): void {
    const runtime = runtimes.get(id);
    if (!runtime) return;
    runtimes.delete(id);
    try {
      runtime.observer.disconnect();
    } catch {
      // Ignore
    }
    try {
      runtime.term.dispose();
    } catch {
      // Ignore
    }
  }

  async function ensurePtyRuntime(id: number): Promise<PtyRuntime | null> {
    const existing = runtimes.get(id);
    if (existing) return existing;
    await nextTick();
    const host = containers.get(id);
    if (!host) return null;

    const [{ Terminal: XTerm }, { FitAddon: XFitAddon }] = await Promise.all([
      import("@xterm/xterm"),
      import("@xterm/addon-fit"),
    ]);

    const term = new XTerm({
      cursorBlink: true,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      fontSize: 14,
      lineHeight: 1.35,
      scrollback: 5000,
      theme: {
        background: "#111214",
        foreground: "#eceef2",
        cursor: "#eceef2",
        selectionBackground: "rgba(94, 162, 255, 0.28)",
        black: "#1a1c20",
        red: "#f87171",
        green: "#4ade80",
        yellow: "#fbbf24",
        blue: "#5ea2ff",
        magenta: "#c084fc",
        cyan: "#38bdf8",
        white: "#eceef2",
        brightBlack: "#676e79",
        brightRed: "#fca5a5",
        brightGreen: "#86efac",
        brightYellow: "#fde68a",
        brightBlue: "#93c5fd",
        brightMagenta: "#d8b4fe",
        brightCyan: "#7dd3fc",
        brightWhite: "#ffffff",
      },
    });
    const fit = new XFitAddon();
    term.loadAddon(fit);
    term.open(host);
    fit.fit();

    term.onData((data) => {
      const socket = sockets.get(id);
      if (socket?.isOpen) socket.send({ type: "input", data });
    });

    const sendResize = (): void => {
      if (host.offsetWidth === 0 || host.offsetHeight === 0) return;
      fit.fit();
      const socket = sockets.get(id);
      if (socket?.isOpen) socket.send({ type: "resize", cols: term.cols, rows: term.rows });
    };

    const observer = new ResizeObserver(() => sendResize());
    observer.observe(host);

    const runtime: PtyRuntime = { term, fit, observer };
    runtimes.set(id, runtime);
    return runtime;
  }

  async function connectPty(term: Term): Promise<void> {
    closeSocket(term.id);
    term.mode = "connecting";
    term.notice = "";

    const runtime = await ensurePtyRuntime(term.id);
    if (!runtime) {
      term.mode = "stream";
      return;
    }

    let opened = false;
    let settled = false;

    try {
      const socket = openTerminalSocket({
        onOpen() {
          opened = true;
          runtime.fit.fit();
          socket.send({ type: "open", cols: runtime.term.cols || 100, rows: runtime.term.rows || 30 });
        },
        onFrame(frame) {
          if (sockets.get(term.id) !== socket) return;

          if (frame.type === "ready") {
            if (frame.mode === "pty") {
              term.mode = "pty";
              term.notice = "";
              if (activeId.value === term.id) {
                runtime.fit.fit();
                runtime.term.focus();
              }
            } else {
              settled = true;
              term.mode = "stream";
              term.notice = frame.reason || "当前环境不支持交互式 PTY，已切换为流式命令模式";
              closeSocket(term.id);
              disposePtyRuntime(term.id);
            }
            return;
          }

          if (frame.type === "chunk" && typeof frame.data === "string") {
            runtime.term.write(frame.data);
            return;
          }

          if (frame.type === "error") {
            term.notice = frame.message || "终端连接失败";
            if (term.mode === "connecting") {
              settled = true;
              term.mode = "stream";
              closeSocket(term.id);
              disposePtyRuntime(term.id);
            } else {
              runtime.term.writeln(`\r\n[错误] ${term.notice}`);
            }
            return;
          }

          if (frame.type === "exit") {
            settled = true;
            term.mode = "exited";
            const code = typeof frame.exitCode === "number" ? frame.exitCode : 0;
            runtime.term.writeln(`\r\n[进程已退出，退出码 ${code}]`);
            closeSocket(term.id);
          }
        },
        onError() {
          if (settled) return;
          if (!opened) {
            settled = true;
            term.mode = "stream";
            term.notice = "交互式终端连接失败，已切换为流式命令模式";
            closeSocket(term.id);
            disposePtyRuntime(term.id);
          }
        },
        onClose() {
          if (sockets.get(term.id) === socket) sockets.delete(term.id);
          if (settled) return;
          settled = true;
          if (term.mode === "pty") {
            term.mode = "exited";
            runtime.term.writeln("\r\n[终端连接已断开]");
          } else if (term.mode === "connecting") {
            term.mode = "stream";
            disposePtyRuntime(term.id);
          }
        },
      });
      sockets.set(term.id, socket);
    } catch {
      term.mode = "stream";
      disposePtyRuntime(term.id);
    }
  }

  async function addTerm(): Promise<void> {
    seq += 1;
    const created = createTerm(seq);
    terms.value.push(created);
    activeId.value = created.id;
    autoFollow.value = true;
    await nextTick();
    void connectPty(created);
  }

  function closeTerm(id: number): void {
    if (terms.value.length === 1) return;
    closeSocket(id);
    disposePtyRuntime(id);
    const index = terms.value.findIndex((term) => term.id === id);
    terms.value = terms.value.filter((term) => term.id !== id);
    if (activeId.value === id) activeId.value = terms.value[Math.max(0, index - 1)]?.id ?? terms.value[0]!.id;
  }

  async function scroll(): Promise<void> {
    if (!autoFollow.value) return;
    await nextTick();
    if (pane.value) pane.value.scrollTop = pane.value.scrollHeight;
  }

  function stop(term = active.value): void {
    if (!term) return;
    const socket = sockets.get(term.id);
    if (socket?.isOpen) socket.send({ type: "stop" });
    if (term.mode === "pty") {
      runtimes.get(term.id)?.term.focus();
    }
  }

  function clearActive(): void {
    const term = active.value;
    if (!term) return;
    if (term.mode === "pty" || term.mode === "exited") {
      runtimes.get(term.id)?.term.clear();
      runtimes.get(term.id)?.term.focus();
    } else {
      term.entries = [];
    }
  }

  function reconnectActive(): void {
    const term = active.value;
    if (!term) return;
    runtimes.get(term.id)?.term.clear();
    void connectPty(term);
  }

  function runShortcut(command: string): void {
    const term = active.value;
    if (!term) return;
    if (term.mode === "pty") {
      const socket = sockets.get(term.id);
      if (socket?.isOpen) {
        socket.send({ type: "input", data: `${command}\r` });
        runtimes.get(term.id)?.term.focus();
      }
      return;
    }
    if (term.mode === "stream") {
      void runStream(command);
    }
  }

  async function runFallbackHttp(term: Term, entry: Entry, text: string): Promise<void> {
    try {
      const result = await runTerminal(text);
      entry.output = result.output || (result.timedOut ? "命令超时" : "");
      entry.exitCode = result.exitCode;
    } catch (caught) {
      entry.output = caught instanceof ApiError ? caught.message : "命令失败";
      entry.exitCode = 1;
    } finally {
      term.busy = false;
      if (activeId.value === term.id) await scroll();
    }
  }

  async function runStream(command = active.value?.draft ?? ""): Promise<void> {
    const term = active.value;
    const text = command.trim();
    if (!term || !text || term.busy) return;
    term.busy = true;
    term.draft = "";
    autoFollow.value = true;
    const entry: Entry = { command: text, output: "", exitCode: null };
    term.entries.push(entry);
    if (activeId.value === term.id) await scroll();

    let opened = false;
    let settled = false;

    try {
      closeSocket(term.id);
      const socket = openTerminalSocket({
        onOpen() {
          opened = true;
          socket.send({ type: "run", command: text });
        },
        onFrame(frame) {
          if (sockets.get(term.id) !== socket) return;
          if (frame.type === "chunk" && typeof frame.data === "string") {
            entry.output += frame.data;
            if (activeId.value === term.id) void scroll();
            return;
          }
          if (frame.type === "error") {
            settled = true;
            entry.output += (entry.output ? "\n" : "") + (frame.message || "命令失败");
            entry.exitCode = 1;
            term.busy = false;
            closeSocket(term.id);
            if (activeId.value === term.id) void scroll();
            return;
          }
          if (frame.type === "exit") {
            settled = true;
            if (!entry.output && frame.timedOut) entry.output = "命令超时";
            entry.exitCode = typeof frame.exitCode === "number" ? frame.exitCode : 0;
            entry.stopped = Boolean(frame.stopped);
            term.busy = false;
            closeSocket(term.id);
            if (activeId.value === term.id) void scroll();
          }
        },
        onError() {
          if (settled) return;
          closeSocket(term.id);
          if (!opened) {
            settled = true;
            void runFallbackHttp(term, entry, text);
          }
        },
        onClose() {
          if (sockets.get(term.id) === socket) sockets.delete(term.id);
          if (settled) return;
          settled = true;
          if (!opened) {
            void runFallbackHttp(term, entry, text);
            return;
          }
          entry.output += (entry.output ? "\n" : "") + "连接已断开";
          entry.exitCode = 1;
          term.busy = false;
          if (activeId.value === term.id) void scroll();
        },
      });
      sockets.set(term.id, socket);
    } catch {
      void runFallbackHttp(term, entry, text);
    }
  }

  function onStreamKeydown(event: KeyboardEvent): void {
    if (event.key === "Enter") {
      event.preventDefault();
      void runStream();
      return;
    }
    if (event.key === "c" && event.ctrlKey && active.value?.busy) {
      event.preventDefault();
      stop();
    }
  }

  watch(activeId, async (id) => {
    await nextTick();
    const runtime = runtimes.get(id);
    if (runtime) {
      runtime.fit.fit();
      const socket = sockets.get(id);
      if (socket?.isOpen) socket.send({ type: "resize", cols: runtime.term.cols, rows: runtime.term.rows });
      runtime.term.focus();
    }
  });

  onMounted(() => {
    const first = terms.value[0];
    if (first) void connectPty(first);
  });

  onUnmounted(() => {
    for (const id of [...sockets.keys()]) closeSocket(id);
    for (const id of [...runtimes.keys()]) disposePtyRuntime(id);
  });

  return {
    terms,
    activeId,
    active,
    pane,
    setContainerRef,
    onScreenScroll,
    addTerm,
    closeTerm,
    stop,
    clearActive,
    reconnectActive,
    runShortcut,
    runStream,
    onStreamKeydown,
  };
}
