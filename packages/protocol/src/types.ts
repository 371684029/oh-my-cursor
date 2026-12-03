import { z } from "zod";

export type AgentEvent =
  | { type: "session.started"; sessionId: string; cwd: string }
  | { type: "assistant.delta"; text: string }
  | { type: "tool.started"; toolCallId: string; name: string; args: unknown }
  | { type: "tool.output"; toolCallId: string; chunk: string }
  | { type: "tool.finished"; toolCallId: string; result: unknown }
  | { type: "file.changed"; path: string; op: "create" | "modify" | "delete" }
  | { type: "session.error"; message: string; code?: string }
  | { type: "session.finished"; exitCode: number };

export type Block =
  | { kind: "user"; text: string }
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
}

export interface HealthResponse {
  ok: boolean;
  keyConfigured: boolean;
  keyCount: number;
  cliAvailable: boolean;
  workspaceValid: boolean;
  busy: boolean;
  message: string;
}

export interface KeyHint {
  id: string;
  hint: string;
  source: "env" | "local";
}

export interface ConfigResponse {
  workspaceRoot: string;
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
}

export interface ViewItem {
  id: string;
  role: "user" | "assistant" | "error";
  text: string;
  tools: ViewTool[];
  files: ViewFile[];
}

export const messageBodySchema = z.object({
  text: z.string().trim().min(1).max(100_000),
});

export const configBodySchema = z.object({
  workspaceRoot: z.string().max(4096),
  cursorBin: z.string().max(500).optional().default(""),
  model: z.string().max(100).optional().default(""),
});

export const keyBodySchema = z.object({
  token: z
    .string()
    .trim()
    .min(20)
    .max(500)
    .regex(/^\S+$/),
});
