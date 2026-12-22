import { z } from "zod";
import { AGENT_IDS, type AgentId } from "./agents.js";
import type { DiffLine, FileDiff } from "./diff.js";
import type { TokenUsage } from "./usage.js";

export type AgentEvent =
  | { type: "session.started"; sessionId: string; cwd: string }
  | { type: "assistant.delta"; text: string }
  | { type: "tool.started"; toolCallId: string; name: string; args: unknown }
  | { type: "tool.output"; toolCallId: string; chunk: string }
  | { type: "tool.finished"; toolCallId: string; result: unknown }
  | {
      type: "file.changed";
      path: string;
      op: "create" | "modify" | "delete";
      added?: number;
      removed?: number;
      lines?: DiffLine[];
      truncated?: boolean;
    }
  | { type: "session.error"; message: string; code?: string }
  | { type: "usage.reported"; turn: TokenUsage; totals: TokenUsage; durationMs?: number }
  | { type: "context.reported"; used: number; size: number }
  | { type: "notice"; severity: string; title: string; description?: string }
  | { type: "plan.created"; planId: string }
  | { type: "session.finished"; exitCode: number };

export type ChatMode = "agent" | "plan" | "ask" | "review" | "goal" | "debug";

export interface AttachmentMeta {
  id: string;
  name: string;
  kind: "image" | "file";
  mediaType: string;
  bytes: number;
}

export type Block =
  | { kind: "user"; text: string; mode?: ChatMode; attachments?: AttachmentMeta[] }
  | { kind: "event"; event: AgentEvent };

export type SessionStatus = "idle" | "running" | "done" | "error";

export interface SessionSummary {
  id: string;
  title: string;
  cwd: string;
  createdAt: string;
  updatedAt: string;
  status: SessionStatus;
}

export interface SessionResponse extends SessionSummary {
  blocks: Block[];
  exitCode?: number;
  cliSessionId?: string;
  model?: string;
  /** Mode id last reported by the ACP agent. The composer still sends the mode the user picked. */
  agentMode?: string;
  usageTotals?: TokenUsage;
  lastUsage?: TokenUsage;
}

export interface HealthResponse {
  ok: boolean;
  keyConfigured: boolean;
  keyCount: number;
  providerConfigured: boolean;
  cliAvailable: boolean;
  workspaceValid: boolean;
  busy: boolean;
  runningSessionId?: string;
  runningSessionIds: string[];
  message: string;
}

export type ProviderApiBackend = "chat_completions" | "messages" | "responses";

export interface ProviderResponse {
  enabled: boolean;
  configured: boolean;
  baseUrl: string;
  modelId: string;
  apiBackend: ProviderApiBackend;
  logicalName: string;
  keyHint: string;
  grokConfigPath: string;
  managedInGrok: boolean;
  setAsDefault: boolean;
  grokDefaultApplied: boolean;
}

export interface GrokConfigResponse {
  path: string;
  content: string;
}

export interface KeyHint {
  id: string;
  hint: string;
  source: "env" | "local";
}

export interface ConfigResponse {
  workspaceRoot: string;
  agentId: AgentId;
  /** Executable override for the selected agent. Empty uses that agent's default command. */
  cursorBin: string;
  model: string;
  approval: "force";
  keys: KeyHint[];
}

export type LogKind = "system" | "assistant" | "tool" | "result" | "error";

export interface LogEntry {
  time: string;
  kind: LogKind;
  summary: string;
  raw: unknown;
}

export interface LogSummary {
  id: string;
  time: string;
  status: "进行中" | "已完成" | "失败";
  title: string;
}

export interface LogResponse {
  id: string;
  entries: LogEntry[];
}

export interface DiffBranchResponse {
  baseLabel: string;
  files: FileDiff[];
  staged?: FileDiff[];
  unstaged?: FileDiff[];
  hasStaged?: boolean;
  /** Distinguishes unconfigured workspace, invalid path, non-git folder, ok, and git errors. */
  status?: "unconfigured" | "invalid" | "not_git" | "ok" | "error";
  /** Set when git could not be read. Empty files alone are not a clean tree. */
  error?: string;
}

export interface DiffCommitResponse {
  hash: string;
  summary: string;
}

export interface DiffSessionResponse {
  sessionId: string;
  title: string;
  files: FileDiff[];
}

export interface ViewTool {
  id: string;
  name: string;
  args: unknown;
  status: "running" | "done" | "error";
  output: string;
}

export interface ViewFile {
  path: string;
  op: "create" | "modify" | "delete";
  added: number;
  removed: number;
  lines: DiffLine[];
  truncated?: boolean;
}

export interface ViewItem {
  id: string;
  role: "user" | "assistant" | "error" | "notice";
  text: string;
  tools: ViewTool[];
  files: ViewFile[];
  mode?: ChatMode;
  attachments: AttachmentMeta[];
  usageTurn?: TokenUsage;
  usageTotals?: TokenUsage;
  planId?: string;
}

export const chatModeSchema = z.enum(["agent", "plan", "ask", "review", "goal", "debug"]);

export const messageBodySchema = z
  .object({
    text: z.string().trim().max(100_000).optional().default(""),
    mode: chatModeSchema.optional().default("agent"),
    attachmentIds: z.array(z.string().uuid()).max(8).optional().default([]),
  })
  .superRefine((value, ctx) => {
    if (!value.text && value.mode !== "review" && value.attachmentIds.length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "请输入内容", path: ["text"] });
    }
  });

export const agentIdSchema = z.enum(AGENT_IDS);

export const selectAgentBodySchema = z.object({
  agentId: agentIdSchema,
});

export const configBodySchema = z.object({
  workspaceRoot: z.string().max(4096),
  agentId: agentIdSchema.optional(),
  cursorBin: z.string().max(500).optional(),
  model: z.string().max(100).optional().default(""),
});

export const sessionTitleBodySchema = z.object({
  title: z.string().trim().min(1, "标题不能为空").max(80, "标题过长"),
});

export const planPatchSchema = z
  .object({
    title: z.string().trim().min(1, "标题不能为空").max(80, "标题过长").optional(),
    body: z.string().max(100_000, "正文过长").optional(),
    status: z.literal("discarded").optional(),
  })
  .refine((value) => value.title !== undefined || value.body !== undefined || value.status !== undefined, {
    message: "没有要修改的内容",
  });

export const terminalBodySchema = z.object({
  command: z.string().trim().min(1, "请输入命令").max(4000, "命令过长"),
});

export const keyBodySchema = z.object({
  token: z
    .string()
    .trim()
    .min(20)
    .max(500)
    .regex(/^\S+$/),
});

export const providerApiBackendSchema = z.enum(["chat_completions", "messages", "responses"]);

export const providerBodySchema = z.object({
  enabled: z.boolean(),
  baseUrl: z.string().trim().max(2048),
  modelId: z.string().trim().max(200),
  apiBackend: providerApiBackendSchema.optional().default("chat_completions"),
  setAsDefault: z.boolean().optional().default(false),
  token: z.string().trim().max(500).optional(),
});

export const grokConfigBodySchema = z.object({
  content: z.string().max(200_000),
});

export const diffStageBodySchema = z
  .object({
    paths: z.array(z.string().min(1).max(1024)).max(200).optional(),
    all: z.boolean().optional(),
  })
  .refine((value) => value.all === true || (value.paths !== undefined && value.paths.length > 0), {
    message: "请选择要操作的文件",
  });

export const diffDiscardBodySchema = z.object({
  path: z.string().min(1, "缺少文件路径").max(1024, "文件路径过长"),
  untracked: z.boolean().optional().default(false),
  confirm: z.literal(true, { errorMap: () => ({ message: "请确认撤销操作" }) }),
});

export const diffCommitBodySchema = z.object({
  message: z.string().trim().min(1, "请输入提交说明").max(2000, "提交说明过长"),
});
