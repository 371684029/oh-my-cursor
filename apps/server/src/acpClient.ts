import { spawn, type ChildProcess } from "node:child_process";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";
import { parseUsage, type ChatMode, type FileDiff, type TokenUsage } from "@oh-my-cursor/protocol";
import type { PromptImage } from "./promptImages.js";
import { noteToolCall, type ToolTrack } from "./acpFiles.js";
import type { AgentLaunch } from "./agentRegistry.js";
import { terminateProcess, type SpawnFn } from "./runner.js";

const TOOL_LABELS: Record<string, string> = {
  readToolCall: "读取文件",
  writeToolCall: "写入文件",
  editToolCall: "编辑文件",
  deleteToolCall: "删除文件",
  shellToolCall: "执行命令",
};

export type AcpEffect =
  | { type: "delta"; text: string }
  | { type: "tool-started"; toolCallId: string; name: string; args: unknown }
  | { type: "tool-finished"; toolCallId: string; name: string; result: unknown; files: FileDiff[] }
  | { type: "usage"; usage: TokenUsage }
  | { type: "context"; used: number; size: number }
  | { type: "notice"; severity: string; title: string; description?: string }
  | { type: "mode"; modeId: string }
  | { type: "plan"; body: string; removed?: boolean };

export interface AcpTurnResult {
  exitCode: number;
  stopped: boolean;
  sawOutput: boolean;
  failureText: string;
  spawnFailed: boolean;
}

export interface AcpHandle {
  readonly child: ChildProcess;
  readonly alive: boolean;
  prompt(input: {
    text: string;
    mode: ChatMode;
    images?: PromptImage[];
    onEffect: (effect: AcpEffect) => void;
  }): Promise<AcpTurnResult>;
  cancel(): void;
  kill(): void;
}

function toolName(name: string | null | undefined, title: string | null | undefined): string {
  if (name && TOOL_LABELS[name]) return TOOL_LABELS[name];
  if (title && title.trim()) return title.trim();
  return name?.trim() || "工具";
}

function allowPermission(mode: ChatMode, params: acp.RequestPermissionRequest): acp.RequestPermissionResponse {
  if (mode === "ask" || mode === "review") {
    const reject =
      params.options.find((item) => item.kind === "reject_once") ??
      params.options.find((item) => item.kind === "reject_always");
    if (!reject) return { outcome: { outcome: "cancelled" } };
    return { outcome: { outcome: "selected", optionId: reject.optionId } };
  }
  const option =
    params.options.find((item) => item.kind === "allow_always") ??
    params.options.find((item) => item.kind === "allow_once");
  if (!option) return { outcome: { outcome: "cancelled" } };
  return { outcome: { outcome: "selected", optionId: option.optionId } };
}

function desiredMode(mode: ChatMode): string {
  if (mode === "plan") return "plan";
  if (mode === "ask" || mode === "review") return "ask";
  return "agent";
}

function planBody(entries: Array<{ status: string; content: string }>): string {
  return entries.map((entry) => `- [${entry.status}] ${entry.content}`).join("\n");
}

export async function openAcpAgent(options: {
  launch: AgentLaunch;
  cwd: string;
  env: NodeJS.ProcessEnv;
  spawnImpl?: SpawnFn;
}): Promise<AcpHandle> {
  const spawnImpl = options.spawnImpl ?? spawn;
  let failureText = "";
  let spawnFailed = false;
  let exitCode: number | null = null;
  let settledExit: ((code: number) => void) | undefined;
  const exited = new Promise<number>((resolve) => {
    settledExit = resolve;
  });
  const child = spawnImpl(options.launch.cmd, options.launch.args, {
    cwd: options.cwd,
    env: options.env,
    shell: false,
    detached: process.platform !== "win32",
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stderr?.on("data", (chunk: Buffer | string) => {
    failureText += String(chunk);
  });
  child.on("error", () => {
    spawnFailed = true;
    if (exitCode === null) {
      exitCode = 1;
      settledExit?.(1);
    }
  });
  child.on("close", (code) => {
    if (exitCode !== null) return;
    const value = code ?? 1;
    setTimeout(() => {
      if (exitCode !== null) return;
      exitCode = value;
      settledExit?.(value);
    }, 30);
  });

  const fail = (spawnError: boolean): AcpHandle => ({
    child,
    get alive() {
      return false;
    },
    prompt: async () => ({
      exitCode: 1,
      stopped: false,
      sawOutput: false,
      failureText,
      spawnFailed: spawnError,
    }),
    cancel() {},
    kill() {
      terminateProcess(child);
    },
  });

  if (!child.stdin || !child.stdout) {
    spawnFailed = true;
    exitCode = 1;
    settledExit?.(1);
    return fail(true);
  }

  const stream = acp.ndJsonStream(
    Writable.toWeb(child.stdin) as WritableStream<Uint8Array>,
    Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
  );
  let turnMode: ChatMode = "agent";
  const connection = acp
    .client({ name: "oh-my-cursor" })
    .onRequest(acp.methods.client.session.requestPermission, (ctx) => allowPermission(turnMode, ctx.params))
    .connect(stream);

  let session: acp.ActiveSession;
  let currentMode = "";
  try {
    const init = await connection.agent.request(acp.methods.agent.initialize, {
      protocolVersion: acp.PROTOCOL_VERSION,
      clientInfo: { name: "oh-my-cursor", title: "oh-my-cursor", version: "2.0.0" },
      clientCapabilities: { plan: {}, session: { notices: {} } },
    });
    if (init.protocolVersion !== acp.PROTOCOL_VERSION) {
      throw new Error(`ACP protocol ${init.protocolVersion} is not supported`);
    }
    if (options.launch.authenticate) {
      const methods = new Set((init.authMethods ?? []).map((method) => method.id));
      const methodId = methods.has("cached_token") ? "cached_token" : methods.has("xai.api_key") ? "xai.api_key" : "";
      if (methodId) {
        await connection.agent.request(acp.methods.agent.authenticate, { methodId });
      }
    }
    session = await connection.agent.buildSession(options.cwd).start();
    currentMode = session.modes?.currentModeId ?? "";
  } catch (error) {
    failureText += error instanceof Error ? error.message : String(error);
    terminateProcess(child);
    return {
      child,
      get alive() {
        return false;
      },
      prompt: async () => ({
        exitCode: 1,
        stopped: false,
        sawOutput: false,
        failureText,
        spawnFailed,
      }),
      cancel() {},
      kill() {
        terminateProcess(child);
      },
    };
  }

  let cancelRequested = false;
  const knownTools = new Map<string, ToolTrack>();

  const handle: AcpHandle = {
    child,
    get alive() {
      return exitCode === null && !spawnFailed;
    },
    cancel() {
      cancelRequested = true;
      void connection.agent.request(acp.methods.agent.session.cancel, { sessionId: session.sessionId }).catch(() => {});
    },
    kill() {
      terminateProcess(child);
    },
    async prompt(input) {
      if (exitCode !== null || spawnFailed) {
        return { exitCode: exitCode ?? 1, stopped: cancelRequested, sawOutput: false, failureText, spawnFailed };
      }
      cancelRequested = false;
      turnMode = input.mode;
      let sawOutput = false;
      const wanted = desiredMode(input.mode);
      const available = session.modes?.availableModes ?? [];
      const modeId = available.find((mode) => mode.id === wanted)?.id;
      if (modeId && modeId !== currentMode) {
        try {
          await connection.agent.request(acp.methods.agent.session.setMode, {
            sessionId: session.sessionId,
            modeId,
          });
          currentMode = modeId;
          input.onEffect({ type: "mode", modeId });
        } catch {
          // The agent did not advertise a usable set_mode result. The prompt still carries the task.
        }
      }
      if (cancelRequested) {
        return { exitCode: 0, stopped: true, sawOutput, failureText, spawnFailed: false };
      }

      const images = input.images ?? [];
      const pending =
        images.length === 0
          ? session.prompt(input.text)
          : session.prompt([
              { type: "text", text: input.text },
              ...images.map((image) => ({ type: "image" as const, mimeType: image.mimeType, data: image.data })),
            ]);
      let response: acp.PromptResponse | undefined;
      while (!response) {
        let message: { kind: "msg"; value: acp.ActiveSessionMessage } | { kind: "exit"; code: number };
        try {
          message = await Promise.race([
            session.nextUpdate().then((value) => ({ kind: "msg" as const, value })),
            exited.then((code) => ({ kind: "exit" as const, code })),
          ]);
        } catch (error) {
          failureText += error instanceof Error ? error.message : String(error);
          await pending.catch(() => undefined);
          return { exitCode: exitCode ?? 1, stopped: cancelRequested, sawOutput, failureText, spawnFailed };
        }
        if (message.kind === "exit") {
          await pending.catch(() => undefined);
          return {
            exitCode: message.code,
            stopped: cancelRequested,
            sawOutput,
            failureText,
            spawnFailed,
          };
        }
        if (message.value.kind === "stop") {
          response = message.value.response;
          break;
        }
        const produced = emitUpdate(message.value.update, input.onEffect, knownTools);
        if (produced) sawOutput = true;
      }
      await pending.catch(() => undefined);
      const usage = parseUsage({ usage: response._meta?.usage });
      if (usage) input.onEffect({ type: "usage", usage });
      const stopped = cancelRequested || response.stopReason === "cancelled";
      const exit =
        stopped ||
        response.stopReason === "end_turn" ||
        response.stopReason === "max_tokens" ||
        response.stopReason === "refusal"
          ? 0
          : 1;
      if (exit !== 0 && !failureText.trim()) failureText += response.stopReason;
      return { exitCode: exit, stopped, sawOutput, failureText, spawnFailed: false };
    },
  };
  return handle;
}

function emitUpdate(
  update: acp.SessionUpdate,
  onEffect: (effect: AcpEffect) => void,
  knownTools: Map<string, ToolTrack>,
): boolean {
  if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text" && update.content.text) {
    onEffect({ type: "delta", text: update.content.text });
    return true;
  }
  if (update.sessionUpdate === "agent_thought_chunk") return false;
  if (update.sessionUpdate === "current_mode_update") {
    onEffect({ type: "mode", modeId: update.currentModeId });
    return false;
  }
  if (update.sessionUpdate === "plan") {
    onEffect({ type: "plan", body: planBody(update.entries) });
    return false;
  }
  if (update.sessionUpdate === "plan_update") {
    const plan = update.plan;
    onEffect({ type: "plan", body: plan.type === "markdown" ? plan.content : planBody(plan.entries) });
    return false;
  }
  if (update.sessionUpdate === "plan_removed") {
    onEffect({ type: "plan", body: "", removed: true });
    return false;
  }
  if (update.sessionUpdate === "usage_update") {
    onEffect({ type: "context", used: update.used, size: update.size });
    return false;
  }
  if (update.sessionUpdate === "notice") {
    onEffect({
      type: "notice",
      severity: update.severity,
      title: update.title,
      description: update.description ?? undefined,
    });
    return true;
  }
  if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
    const noted = noteToolCall(knownTools, update);
    if (noted.started) {
      onEffect({
        type: "tool-started",
        toolCallId: update.toolCallId,
        name: toolName(noted.started.name, noted.started.title),
        args: noted.started.args,
      });
    }
    if (noted.finished) {
      onEffect({
        type: "tool-finished",
        toolCallId: update.toolCallId,
        name: toolName(noted.finished.name, noted.finished.title),
        result: noted.finished.result,
        files: noted.finished.files,
      });
    }
    return true;
  }
  return false;
}
