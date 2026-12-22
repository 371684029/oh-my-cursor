import { z } from "zod";
import type { AgentId } from "./agents.js";
import type { DiffLine, FileDiff } from "./diff.js";
import type { PlanStatus } from "./plan.js";
import type { ChatMode, LogEntry, SessionSummary } from "./types.js";
import type { TokenUsage } from "./usage.js";
import { agentIdSchema, chatModeSchema } from "./types.js";

export type ControlActor = "web" | "api";
export type ShareTtl = "permanent" | "7d" | "30d";
export type RunState = "submitted" | "working" | "input_required" | "completed" | "failed" | "canceled";
export type ArtifactKind = "log" | "diff" | "plan" | "summary";

export interface ShellCollabConfig {
  followFocus: boolean;
  autoShare: boolean;
  shareTtl: ShareTtl;
  publicBaseUrl: string;
  artifactRetentionRuns: number;
  defaultCallbackUrl: string;
}

export const DEFAULT_SHELL_COLLAB_CONFIG: ShellCollabConfig = {
  followFocus: true,
  autoShare: true,
  shareTtl: "permanent",
  publicBaseUrl: "",
  artifactRetentionRuns: 200,
  defaultCallbackUrl: "",
};

export interface ComposerState {
  sessionId: string;
  draft: string;
  mode: ChatMode;
  agentId?: AgentId;
  model?: string;
  attachmentIds: string[];
  revision: number;
  lastSeq?: number;
  lastClientId?: string;
  lastActor: ControlActor;
  humanTypingUntil?: string;
  updatedAt: string;
}

export interface ComposerResponse extends ComposerState {
  humanActive: boolean;
}

export interface RunSummary {
  id: string;
  sessionId: string;
  state: RunState;
  source: ControlActor;
  canceledBy?: ControlActor;
  externalRef?: string;
  headline: string;
  changedFilesCount: number;
  planId?: string;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
}

export interface WebhookDelivery {
  id: string;
  event: string;
  url: string;
  status: "pending" | "delivered" | "failed";
  attempts: number;
  lastHttpStatus?: number;
  lastError?: string;
  updatedAt: string;
}

export interface RunRecord {
  id: string;
  sessionId: string;
  state: RunState;
  source: ControlActor;
  canceledBy?: ControlActor;
  idempotencyKey?: string;
  externalRef?: string;
  callbackUrl?: string;
  input: {
    prompt: string;
    mode: ChatMode;
    agentId: AgentId;
    model: string;
    attachmentIds: string[];
    includeWorkspaceDiff?: boolean;
    autoShare?: boolean;
  };
  timing: {
    createdAt: string;
    startedAt?: string;
    updatedAt: string;
    finishedAt?: string;
  };
  usage?: {
    turn?: TokenUsage;
    totals?: TokenUsage;
    contextWindow?: { used: number; size: number };
  };
  summary?: {
    headline: string;
    text: string;
    changedFilesCount: number;
    planId?: string;
    errorMessage?: string;
  };
  artifactIds: Partial<Record<ArtifactKind, string>>;
  shareLinks?: Partial<Record<ArtifactKind, string>>;
  webhooks?: WebhookDelivery[];
}

export interface LogArtifactPayload {
  entries: LogEntry[];
}

export interface DiffArtifactPayload {
  source: "session" | "workspace" | "both";
  files: FileDiff[];
  workspaceFiles?: FileDiff[];
  workspaceDiffNote?: string;
}

export interface PlanArtifactPayload {
  planId: string;
  title: string;
  status: PlanStatus;
  body: string;
}

export interface SummaryArtifactPayload {
  runId: string;
  sessionId: string;
  headline: string;
  text: string;
  state: RunState;
  source: ControlActor;
  canceledBy?: ControlActor;
  changedFilesCount: number;
  planId?: string;
  errorMessage?: string;
  timing: RunRecord["timing"];
  usage?: RunRecord["usage"];
  links: Partial<Record<ArtifactKind, string>>;
}

export interface ArtifactRecord {
  id: string;
  runId: string;
  sessionId: string;
  kind: ArtifactKind;
  title: string;
  createdAt: string;
  truncated?: boolean;
  payload: LogArtifactPayload | DiffArtifactPayload | PlanArtifactPayload | SummaryArtifactPayload;
}

export interface ShareRecord {
  token: string;
  artifactId: string;
  runId: string;
  kind: ArtifactKind;
  createdAt: string;
  expiresAt?: string;
  revokedAt?: string;
}

export interface ArtifactWithShare {
  id: string;
  runId: string;
  sessionId: string;
  kind: ArtifactKind;
  title: string;
  createdAt: string;
  truncated?: boolean;
  apiUrl: string;
  share?: {
    token: string;
    url: string;
    apiUrl: string;
    expiresAt?: string;
  };
}

export interface RunDetailResponse extends RunRecord {
  artifacts: ArtifactWithShare[];
  eventsUrl: string;
  artifactsUrl: string;
}

export interface PublicShareResponse {
  kind: ArtifactKind;
  title: string;
  createdAt: string;
  truncated?: boolean;
  expiresAt?: string;
  payload: ArtifactRecord["payload"];
}

export interface AgentCard {
  name: string;
  version: string;
  protocol: "oh-my-cursor/v1";
  capabilities: {
    streaming: "sse+ws";
    sharedComposer: true;
    serverPacedTyping: true;
    planApproval: true;
    artifactLinks: ArtifactKind[];
    webhooks: true;
    authMode: "loopback" | "loopback+bearer";
  };
  agents: Array<{ id: AgentId; label: string }>;
  modes: ChatMode[];
  endpoints: Record<string, string>;
}

export interface RunSseEvent {
  seq: number;
  type:
    | "status.updated"
    | "composer.updated"
    | "delta"
    | "tool"
    | "file.changed"
    | "plan.created"
    | "artifact.created"
    | "run.finished";
  time: string;
  data: unknown;
}

export type ShellWsFrame =
  | { type: "shell.ready"; serverTime: string }
  | { type: "session.created"; session: SessionSummary; source: ControlActor }
  | { type: "session.focus"; sessionId: string; source: ControlActor }
  | { type: "composer.updated"; composer: ComposerResponse; delta?: string; originClientId?: string }
  | { type: "run.updated"; run: RunSummary };

export type SharedDiffLine = DiffLine;

export const shareTtlSchema = z.enum(["permanent", "7d", "30d"]);

export const shellCollabConfigSchema = z.object({
  followFocus: z.boolean().optional(),
  autoShare: z.boolean().optional(),
  shareTtl: shareTtlSchema.optional(),
  publicBaseUrl: z
    .string()
    .trim()
    .max(2048)
    .refine((value) => {
      if (!value) return true;
      try {
        const parsed = new URL(value);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    }, "对外链接前缀必须是有效的 http/https 地址")
    .optional(),
  artifactRetentionRuns: z.number().int().min(10).max(5000).optional(),
  defaultCallbackUrl: z
    .string()
    .trim()
    .max(2048)
    .refine((value) => {
      if (!value) return true;
      try {
        const parsed = new URL(value);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    }, "回调地址必须是有效的 http/https 地址")
    .optional(),
});

export const apiV1SessionCreateSchema = z.object({
  title: z.string().trim().min(1).max(80).optional(),
  focus: z.boolean().optional().default(false),
});

export const composerPatchSchema = z.object({
  draft: z.string().max(100_000).optional(),
  mode: chatModeSchema.optional(),
  agentId: agentIdSchema.nullable().optional(),
  model: z.string().max(200).nullable().optional(),
  attachmentIds: z.array(z.string().uuid()).max(8).optional(),
  expectedRevision: z.number().int().min(0).optional(),
  clientId: z.string().max(120).optional(),
  actor: z.enum(["web", "api"]).optional(),
  humanTyping: z.boolean().optional(),
  force: z.boolean().optional().default(false),
});

export const composerAppendSchema = z.object({
  text: z.string().max(50_000),
  seq: z.number().int().min(0).optional(),
  expectedRevision: z.number().int().min(0).optional(),
  clientId: z.string().max(120).optional(),
  actor: z.enum(["web", "api"]).optional(),
  force: z.boolean().optional().default(false),
});

export const composerTypeSchema = z.object({
  text: z.string().min(1).max(50_000),
  delayMs: z.number().int().min(0).max(500).optional().default(24),
  chunkSize: z.number().int().min(1).max(200).optional().default(1),
  replace: z.boolean().optional().default(false),
  expectedRevision: z.number().int().min(0).optional(),
  clientId: z.string().max(120).optional(),
  force: z.boolean().optional().default(false),
});

export const composerClearSchema = z.object({
  expectedRevision: z.number().int().min(0).optional(),
  clientId: z.string().max(120).optional(),
  actor: z.enum(["web", "api"]).optional(),
  force: z.boolean().optional().default(false),
});

export const composerSendSchema = z.object({
  expectedRevision: z.number().int().min(0).optional(),
  overrideText: z.string().max(100_000).optional(),
  mode: chatModeSchema.optional(),
  agentId: agentIdSchema.optional(),
  model: z.string().max(200).optional(),
  idempotencyKey: z.string().trim().min(1).max(160).optional(),
  callbackUrl: z.string().trim().max(2048).optional(),
  externalRef: z.string().trim().max(160).optional(),
  autoShare: z.boolean().optional(),
  includeWorkspaceDiff: z.boolean().optional().default(false),
  clientId: z.string().max(120).optional(),
  force: z.boolean().optional().default(false),
});

export const shareCreateSchema = z.object({
  expiresInSec: z.number().int().min(60).max(365 * 24 * 3600).optional(),
  ttl: shareTtlSchema.optional(),
});

export const webhookTestSchema = z.object({
  callbackUrl: z.string().trim().min(1).max(2048).optional(),
});

export function normalizeShellCollabConfig(raw?: Partial<ShellCollabConfig> | null): ShellCollabConfig {
  const ttl = raw?.shareTtl === "7d" || raw?.shareTtl === "30d" ? raw.shareTtl : "permanent";
  const retention =
    typeof raw?.artifactRetentionRuns === "number" && Number.isFinite(raw.artifactRetentionRuns)
      ? Math.min(5000, Math.max(10, Math.round(raw.artifactRetentionRuns)))
      : DEFAULT_SHELL_COLLAB_CONFIG.artifactRetentionRuns;
  return {
    followFocus: typeof raw?.followFocus === "boolean" ? raw.followFocus : DEFAULT_SHELL_COLLAB_CONFIG.followFocus,
    autoShare: typeof raw?.autoShare === "boolean" ? raw.autoShare : DEFAULT_SHELL_COLLAB_CONFIG.autoShare,
    shareTtl: ttl,
    publicBaseUrl: typeof raw?.publicBaseUrl === "string" ? raw.publicBaseUrl.trim().replace(/\/+$/, "") : "",
    artifactRetentionRuns: retention,
    defaultCallbackUrl: typeof raw?.defaultCallbackUrl === "string" ? raw.defaultCallbackUrl.trim() : "",
  };
}

export function computeShareExpiry(ttl: ShareTtl, nowMs = Date.now(), expiresInSec?: number): string | undefined {
  if (typeof expiresInSec === "number" && expiresInSec > 0) {
    return new Date(nowMs + expiresInSec * 1000).toISOString();
  }
  if (ttl === "7d") return new Date(nowMs + 7 * 24 * 3600 * 1000).toISOString();
  if (ttl === "30d") return new Date(nowMs + 30 * 24 * 3600 * 1000).toISOString();
  return undefined;
}
