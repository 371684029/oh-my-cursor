import type {
  AgentId,
  AttachmentMeta,
  ChatMode,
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
  NotifyLevel,
  ProviderApiBackend,
  ProviderResponse,
  QuotaClaimResponse,
  QuotasOverviewResponse,
  SessionResponse,
  SessionSummary,
} from "@oh-my-cursor/protocol";

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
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
  const data = (await response.json().catch(() => ({}))) as { message?: string };
  if (!response.ok) throw new ApiError(response.status, data.message || "请求失败");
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

export interface NotifySettings {
  level: NotifyLevel;
  webhookConfigured: boolean;
  secretConfigured: boolean;
}

export function getNotify(): Promise<NotifySettings> {
  return request("/api/notify");
}

export function putNotify(body: {
  level: NotifyLevel;
  webhook?: string;
  secret?: string;
  clearWebhook?: boolean;
  clearSecret?: boolean;
}): Promise<NotifySettings> {
  return request("/api/notify", { method: "PUT", body: JSON.stringify(body) });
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
): Promise<{ ok: boolean }> {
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

export function executePlan(id: string): Promise<{ ok: boolean; sessionId: string }> {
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
