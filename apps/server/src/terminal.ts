import { spawn } from "node:child_process";
import { terminateProcess } from "./runner.js";

const OUTPUT_LIMIT = 200_000;

export interface StreamingCommandHandle {
  kill: () => void;
}

export function startWorkspaceCommand(
  cwd: string,
  command: string,
  handlers: {
    onChunk: (chunk: string) => void;
    onExit: (result: { exitCode: number; timedOut: boolean; stopped: boolean }) => void;
  },
  timeoutMs = 60_000,
): StreamingCommandHandle {
  const child = spawn(command, {
    cwd,
    shell: true,
    detached: process.platform !== "win32",
    env: {
      ...process.env,
      NO_COLOR: "1",
      CURSOR_API_KEY: "",
      CURSOR_API_KEYS: "",
      OH_MY_CURSOR_PROVIDER_KEY: "",
    },
  });

  let totalLength = 0;
  let settled = false;
  let stopped = false;
  let truncated = false;

  const finish = (exitCode: number, timedOut: boolean): void => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    handlers.onExit({ exitCode, timedOut, stopped });
  };

  const take = (chunk: Buffer): void => {
    if (settled || truncated) return;
    const text = chunk.toString("utf8");
    if (!text) return;
    if (totalLength + text.length > OUTPUT_LIMIT) {
      const remaining = Math.max(0, OUTPUT_LIMIT - totalLength);
      const piece = `${text.slice(0, remaining)}\n…输出已截断`;
      totalLength = OUTPUT_LIMIT;
      truncated = true;
      handlers.onChunk(piece);
      terminateProcess(child);
      return;
    }
    totalLength += text.length;
    handlers.onChunk(text);
  };

  child.stdout?.on("data", take);
  child.stderr?.on("data", take);
  child.on("error", () => finish(1, false));
  child.on("close", (code) => finish(code ?? 1, false));

  const timer = setTimeout(() => {
    if (settled) return;
    handlers.onChunk("\n命令超时");
    terminateProcess(child);
    finish(1, true);
  }, timeoutMs);
  timer.unref?.();

  return {
    kill(): void {
      if (settled) return;
      stopped = true;
      terminateProcess(child);
    },
  };
}

export function runWorkspaceCommand(
  cwd: string,
  command: string,
  timeoutMs = 60_000,
): Promise<{ exitCode: number; output: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    let output = "";
    startWorkspaceCommand(
      cwd,
      command,
      {
        onChunk(chunk) {
          output += chunk;
        },
        onExit({ exitCode, timedOut }) {
          resolve({ exitCode, output, timedOut });
        },
      },
      timeoutMs,
    );
  });
}
