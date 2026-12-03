import { z } from "zod";

export const fileOpSchema = z.enum(["create", "modify", "delete"]);
export type FileOp = z.infer<typeof fileOpSchema>;

export const agentEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("session.started"),
    sessionId: z.string(),
    cwd: z.string(),
  }),
  z.object({
    type: z.literal("assistant.delta"),
    text: z.string(),
  }),
  z.object({
    type: z.literal("tool.started"),
    toolCallId: z.string(),
    name: z.string(),
    args: z.unknown(),
  }),
  z.object({
    type: z.literal("tool.output"),
    toolCallId: z.string(),
    chunk: z.string(),
  }),
  z.object({
    type: z.literal("tool.finished"),
    toolCallId: z.string(),
    result: z.unknown(),
  }),
  z.object({
    type: z.literal("file.changed"),
    path: z.string(),
    op: fileOpSchema,
  }),
  z.object({
    type: z.literal("session.error"),
    message: z.string(),
    code: z.string().optional(),
  }),
  z.object({
    type: z.literal("session.finished"),
    exitCode: z.number(),
  }),
]);

export type AgentEvent = z.infer<typeof agentEventSchema>;

export const chatBlockSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("user"), text: z.string() }),
  z.object({ kind: z.literal("assistant"), text: z.string() }),
  z.object({
    kind: z.literal("tool"),
    id: z.string(),
    name: z.string(),
    status: z.enum(["running", "finished", "error"]),
    output: z.string(),
  }),
  z.object({
    kind: z.literal("file"),
    path: z.string(),
    op: fileOpSchema,
  }),
  z.object({ kind: z.literal("error"), text: z.string() }),
]);

export type ChatBlock = z.infer<typeof chatBlockSchema>;

export const sessionStatusSchema = z.enum([
  "idle",
  "running",
  "finished",
  "error",
  "stopped",
]);
export type SessionStatus = z.infer<typeof sessionStatusSchema>;

export const sessionStateSchema = z.object({
  id: z.string(),
  title: z.string(),
  cwd: z.string(),
  model: z.string(),
  createdAt: z.string(),
  status: sessionStatusSchema,
  prompt: z.string(),
  blocks: z.array(chatBlockSchema),
  exitCode: z.number().nullable(),
  cliSessionId: z.string(),
  cliModel: z.string(),
});

export type SessionState = z.infer<typeof sessionStateSchema>;

export const appConfigSchema = z.object({
  workspaceRoot: z.string(),
  cursorBin: z.string(),
  model: z.string(),
  approval: z.literal("force"),
});

export type AppConfig = z.infer<typeof appConfigSchema>;

export const putConfigSchema = z.object({
  workspaceRoot: z.string(),
  model: z.string().optional(),
});

export const postMessageSchema = z.object({
  text: z.string(),
});

export const logKindSchema = z.enum([
  "system",
  "assistant",
  "tool",
  "result",
  "error",
]);
export type LogKind = z.infer<typeof logKindSchema>;

export const logLineSchema = z.object({
  seq: z.number(),
  time: z.string(),
  kind: logKindSchema,
  summary: z.string(),
  raw: z.unknown(),
});

export type LogLine = z.infer<typeof logLineSchema>;

export const logRunSchema = z.object({
  id: z.string(),
  time: z.string(),
  status: z.string(),
  title: z.string(),
});

export type LogRun = z.infer<typeof logRunSchema>;

export const healthSchema = z.object({
  keyConfigured: z.boolean(),
  cliOk: z.boolean(),
  cliVersion: z.string(),
  workspaceOk: z.boolean(),
  workspaceRoot: z.string(),
  busy: z.boolean(),
});

export type HealthStatus = z.infer<typeof healthSchema>;

export type ServerMessage =
  | AgentEvent
  | { type: "session.snapshot"; session: SessionState }
  | { type: "log.line"; line: LogLine };

export const PROMPT_PREFIX = "请用中文回复。";
export const ONE_SHOT_MESSAGE = "这一版每次只发一条。下一句请点新对话。";
export const MAX_PROMPT_CHARS = 100_000;

export const messages = {
  noKey: "未配置密钥",
  badWorkspace: "仓库路径无效",
  busy: "已有任务在运行",
  spawnFailed: "启动失败",
  oneShot: ONE_SHOT_MESSAGE,
  promptTooLong: "提示过长",
  emptyPrompt: "请输入内容",
  badModel: "模型名称无效",
  notFound: "找不到会话",
} as const;

export function sessionStatusLabel(status: SessionStatus, exitCode: number | null): string {
  if (status === "running") return "运行中";
  if (status === "stopped") return "已停止";
  if (status === "error" || (exitCode !== null && exitCode !== 0)) return "失败";
  if (status === "finished") return "已完成";
  return "空闲";
}
