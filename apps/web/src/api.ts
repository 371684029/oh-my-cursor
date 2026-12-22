import type {
  AgentId,
  ArtifactWithShare,
  AttachmentMeta,
  ChatMode,
  ComposerResponse,
  ConfigResponse,
  HealthResponse,
  KeyHint,
  LogKind,
  DiffBranchResponse,
  DiffCommitResponse,
  DiffSessionResponse,
  PlanDetail,
  PlanSummary,
  LogResponse,
  GrokConfigResponse,
  LogSummary,
  ProviderApiBackend,
  ProviderResponse,
  PublicShareResponse,
  QuotaClaimResponse,
  QuotasOverviewResponse,
  RunDetailResponse,
  RunSummary,
  SessionResponse,
  SessionSummary,
  ShellCollabConfig,
  WebhookDelivery,
} from "@oh-my-cursor/protocol";

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const data = (await response.json().catch(() => ({}))) as { message?: string; code?: string };
  if (!response.ok) throw new ApiError(response.status, data.message || "请求失败", data.code);
  return data as T;
}

export function getHealth(): Promise<HealthResponse> {
  return request("/api/health");
}

export function getConfig(): Promise<ConfigResponse> {
  return request("/api/config");
}

export function putConfig(body: {
  workspaceRoot: string;
  agentId?: ConfigResponse["agentId"];
  cursorBin: string;
  model: string;
}): Promise<ConfigResponse> {
  return request("/api/config", { method: "PUT", body: JSON.stringify(body) });
}

export function getProvider(): Promise<ProviderResponse> {
  return request("/api/provider");
}

export function putProvider(body: {
  enabled: boolean;
  baseUrl: string;
  modelId: string;
  apiBackend: ProviderApiBackend;
  setAsDefault: boolean;
  token?: string;
}): Promise<ProviderResponse> {
  return request("/api/provider", { method: "PUT", body: JSON.stringify(body) });
}

export function getGrokConfig(): Promise<GrokConfigResponse> {
  return request("/api/grok-config");
}

export function putGrokConfig(content: string): Promise<GrokConfigResponse> {
  return request("/api/grok-config", { method: "PUT", body: JSON.stringify({ content }) });
}

export function createSession(): Promise<SessionResponse> {
  return request("/api/sessions", { method: "POST" });
}

export function listSessions(): Promise<SessionSummary[]> {
  return request("/api/sessions");
}

export function getSession(id: string): Promise<SessionResponse> {
  return request(`/api/sessions/${id}`);
}

export function deleteSession(id: string): Promise<{ ok: boolean }> {
  return request(`/api/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function patchSessionTitle(id: string, title: string): Promise<SessionSummary> {
  return request(`/api/sessions/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify({ title }),
  });
}

export function postMessage(
  id: string,
  body: { text: string; mode: ChatMode; attachmentIds: string[] },
): Promise<{ ok: boolean; runId?: string }> {
  return request(`/api/sessions/${id}/messages`, { method: "POST", body: JSON.stringify(body) });
}

export async function uploadAttachment(sessionId: string, file: File): Promise<AttachmentMeta> {
  const body = new FormData();
  body.set("file", file);
  const response = await fetch(`/api/sessions/${sessionId}/attachments`, { method: "POST", body });
  const data = (await response.json().catch(() => ({}))) as { message?: string };
  if (!response.ok) throw new ApiError(response.status, data.message || "文件无效");
  return data as AttachmentMeta;
}

export function deleteAttachment(id: string): Promise<{ ok: boolean }> {
  return request(`/api/attachments/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function listFiles(query: string): Promise<{ files: string[] }> {
  return request(`/api/files?q=${encodeURIComponent(query)}`);
}

export function stopSession(id: string): Promise<{ ok: boolean }> {
  return request(`/api/sessions/${id}/stop`, { method: "POST" });
}

export function addKey(token: string): Promise<KeyHint> {
  return request("/api/keys", { method: "POST", body: JSON.stringify({ token }) });
}

export function removeKey(id: string): Promise<{ ok: boolean }> {
  return request(`/api/keys/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function listLogs(): Promise<LogSummary[]> {
  return request("/api/logs");
}

export function getLog(id: string, kind?: LogKind): Promise<LogResponse> {
  const query = kind ? `?kind=${encodeURIComponent(kind)}` : "";
  return request(`/api/logs/${id}${query}`);
}

export function getBranchDiff(): Promise<DiffBranchResponse> {
  return request("/api/diff/branch");
}

export function stageDiff(body: { paths?: string[]; all?: boolean }): Promise<{ ok: boolean; diff: DiffBranchResponse }> {
  return request("/api/diff/stage", { method: "POST", body: JSON.stringify(body) });
}

export function unstageDiff(body: { paths?: string[]; all?: boolean }): Promise<{ ok: boolean; diff: DiffBranchResponse }> {
  return request("/api/diff/unstage", { method: "POST", body: JSON.stringify(body) });
}

export function discardDiff(body: {
  path: string;
  untracked?: boolean;
  confirm: true;
}): Promise<{ ok: boolean; diff: DiffBranchResponse }> {
  return request("/api/diff/discard", { method: "POST", body: JSON.stringify(body) });
}

export function commitDiff(message: string): Promise<DiffCommitResponse & { diff: DiffBranchResponse }> {
  return request("/api/diff/commit", { method: "POST", body: JSON.stringify({ message }) });
}

export function getSessionDiff(id: string): Promise<DiffSessionResponse> {
  return request(`/api/diff/session/${encodeURIComponent(id)}`);
}

export function listPlans(sessionId?: string): Promise<PlanSummary[]> {
  const query = sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : "";
  return request(`/api/plans${query}`);
}

export function getPlan(id: string): Promise<PlanDetail> {
  return request(`/api/plans/${encodeURIComponent(id)}`);
}

export function patchPlan(id: string, body: { title?: string; body?: string; status?: "discarded" }): Promise<PlanDetail> {
  return request(`/api/plans/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) });
}

export function executePlan(id: string): Promise<{ ok: boolean; sessionId: string; runId?: string }> {
  return request(`/api/plans/${encodeURIComponent(id)}/execute`, { method: "POST", body: "{}" });
}

export function runTerminal(command: string): Promise<{ exitCode: number; output: string; timedOut: boolean }> {
  return request("/api/terminal", { method: "POST", body: JSON.stringify({ command }) });
}

export function selectAgent(agentId: AgentId): Promise<ConfigResponse> {
  return request("/api/config/agent", { method: "PATCH", body: JSON.stringify({ agentId }) });
}

export function getQuotas(): Promise<QuotasOverviewResponse> {
  return request("/api/quotas");
}

export function refreshQuotas(): Promise<QuotasOverviewResponse> {
  return request("/api/quotas/refresh", { method: "POST", body: "{}" });
}

export function claimQuotas(body: { providerId?: string; all?: boolean }): Promise<QuotaClaimResponse> {
  return request("/api/quotas/claim", { method: "POST", body: JSON.stringify(body) });
}

export function patchQuotaPrefs(
  id: string,
  body: { includeInAutoClaim?: boolean; permanentLockEnabled?: boolean; markClaimedToday?: boolean },
): Promise<QuotasOverviewResponse> {
  return request(`/api/quotas/${encodeURIComponent(id)}/prefs`, { method: "PATCH", body: JSON.stringify(body) });
}

export function putQuotaSettings(dshHome: string): Promise<QuotasOverviewResponse> {
  return request("/api/quotas/settings", { method: "PUT", body: JSON.stringify({ dshHome }) });
}

// v3.0.0 collaboration, composer, runs, artifacts, shares, and webhooks
export interface ApiV1HealthResponse {
  ok: boolean;
  version: string;
  protocol: string;
  authMode: "loopback" | "loopback+bearer";
  tokenEnabled: boolean;
  callbackAllowlistConfigured: boolean;
  webhookSecretConfigured: boolean;
}

export function getApiV1Health(): Promise<ApiV1HealthResponse> {
  return request("/api/v1/health");
}

export function getCollabConfig(): Promise<ShellCollabConfig> {
  return request("/api/v1/collab-config");
}

export function putCollabConfig(patch: Partial<ShellCollabConfig>): Promise<ShellCollabConfig> {
  return request("/api/v1/collab-config", { method: "PUT", body: JSON.stringify(patch) });
}

export function getComposer(sessionId: string): Promise<ComposerResponse> {
  return request(`/api/v1/sessions/${encodeURIComponent(sessionId)}/composer`);
}

export function patchComposer(
  sessionId: string,
  body: {
    draft?: string;
    mode?: ChatMode;
    agentId?: AgentId | null;
    model?: string | null;
    attachmentIds?: string[];
    expectedRevision?: number;
    clientId?: string;
    actor?: "web" | "api";
    humanTyping?: boolean;
    force?: boolean;
  },
): Promise<ComposerResponse> {
  return request(`/api/v1/sessions/${encodeURIComponent(sessionId)}/composer`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function listRuns(params?: { sessionId?: string; limit?: number }): Promise<RunSummary[]> {
  const qs = new URLSearchParams();
  if (params?.sessionId) qs.set("sessionId", params.sessionId);
  if (params?.limit) qs.set("limit", String(params.limit));
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return request(`/api/v1/runs${suffix}`);
}

export function getRun(runId: string): Promise<RunDetailResponse> {
  return request(`/api/v1/runs/${encodeURIComponent(runId)}`);
}

export function approveRunApi(runId: string): Promise<{ ok: boolean; execution: RunDetailResponse }> {
  return request(`/api/v1/runs/${encodeURIComponent(runId)}/approve`, { method: "POST", body: "{}" });
}

export function cancelRunApi(runId: string): Promise<{ ok: boolean; run: RunDetailResponse }> {
  return request(`/api/v1/runs/${encodeURIComponent(runId)}/cancel`, { method: "POST", body: "{}" });
}

export function getRunArtifacts(runId: string): Promise<{ runId: string; artifacts: ArtifactWithShare[] }> {
  return request(`/api/v1/runs/${encodeURIComponent(runId)}/artifacts`);
}

export function issueArtifactShare(
  artifactId: string,
  body?: { expiresInSec?: number; ttl?: "permanent" | "7d" | "30d" },
): Promise<{ token: string; url: string; apiUrl: string; expiresAt?: string }> {
  return request(`/api/v1/artifacts/${encodeURIComponent(artifactId)}/share`, {
    method: "POST",
    body: JSON.stringify(body ?? {}),
  });
}

export function revokeArtifactShare(artifactId: string): Promise<{ ok: boolean; revoked: number }> {
  return request(`/api/v1/artifacts/${encodeURIComponent(artifactId)}/share`, { method: "DELETE" });
}

export function revokeAllShares(): Promise<{ ok: boolean; revoked: number }> {
  return request("/api/v1/shares/revoke-all", { method: "POST", body: "{}" });
}

export function testWebhook(callbackUrl?: string): Promise<WebhookDelivery> {
  return request("/api/v1/webhooks/test", {
    method: "POST",
    body: JSON.stringify({ callbackUrl: callbackUrl || undefined }),
  });
}

export function getPublicShare(token: string): Promise<PublicShareResponse> {
  return request(`/api/public/share/${encodeURIComponent(token)}`);
}
