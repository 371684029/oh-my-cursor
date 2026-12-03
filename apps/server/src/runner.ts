import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import readline from "node:readline";
import type { ChatMode } from "@oh-my-cursor/protocol";

export type SpawnFn = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess;

export interface SpawnRecord {
  cmd: string;
  args: string[];
  cwd?: string;
  envHasKey: boolean;
  keyHint: string;
  envHasPool: boolean;
}

export function resolveCommand(cursorBin: string): { cmd: string; prefix: string[] } {
  const configured = cursorBin.trim();
  const fromEnv = (process.env.CURSOR_CLI_BIN ?? "").trim();
  const value = configured || fromEnv || "agent";
  const parts = value.split(/\s+/).filter(Boolean);
  return { cmd: parts[0] ?? "agent", prefix: parts.slice(1) };
}

export function agentArgs(
  prefix: string[],
  prompt: string,
  model: string,
  resumeId?: string,
  mode: ChatMode = "agent",
): string[] {
  const args = [...prefix, "-p"];
  if (mode === "plan") args.push("--mode", "plan");
  else if (mode === "ask" || mode === "review") args.push("--mode", "ask");
  else args.push("--force");
  args.push("--output-format", "stream-json", "--stream-partial-output");
  if (model.trim()) args.push("--model", model.trim());
  if (resumeId) args.push("--resume", resumeId);
  args.push(prompt);
  return args;
}

export function startProcess(options: {
  cmd: string;
  args: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  spawnImpl?: SpawnFn;
  onLine: (line: string) => void;
  onStderr: (text: string) => void;
  onError: () => void;
  onClose: (code: number) => void;
}): ChildProcess {
  const spawnImpl = options.spawnImpl ?? spawn;
  const child = spawnImpl(options.cmd, options.args, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let settled = false;
  const settle = (code: number) => {
    if (settled) return;
    settled = true;
    options.onClose(code);
  };
  if (child.stdout) {
    const lines = readline.createInterface({ input: child.stdout });
    lines.on("line", options.onLine);
  }
  child.stderr?.on("data", (chunk: Buffer | string) => {
    const text = String(chunk).trim();
    if (text) options.onStderr(text);
  });
  child.on("error", () => {
    options.onError();
    settle(1);
  });
  child.on("close", (code) => {
    settle(code ?? 1);
  });
  return child;
}
