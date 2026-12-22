import type { ChildProcess, SpawnOptions } from "node:child_process";

export type SpawnFn = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;

export interface SpawnRecord {
  cmd: string;
  args: string[];
  cwd?: string;
  envHasKey: boolean;
  keyHint: string;
  envHasPool: boolean;
  pid?: number;
}

export function tokenizeCommand(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < input.length) {
        current += input[i + 1]!;
        i += 1;
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

export function terminateProcess(child: ChildProcess | undefined, graceMs = 3000): void {
  if (!child) return;
  const pid = child.pid;
  const sendSignal = (signal: NodeJS.Signals): void => {
    if (pid && process.platform !== "win32") {
      try {
        process.kill(-pid, signal);
        return;
      } catch {
        // Fallback to direct child signal if not a process group leader (e.g. mocked child).
      }
    }
    try {
      child.kill(signal);
    } catch {
      // Ignore already-exited process.
    }
  };

  sendSignal("SIGTERM");

  if (child.exitCode !== null || child.killed) return;
  const timer = setTimeout(() => {
    if (child.exitCode === null) {
      sendSignal("SIGKILL");
    }
  }, graceMs);
  timer.unref?.();
  child.once("exit", () => clearTimeout(timer));
  child.once("close", () => clearTimeout(timer));
}
