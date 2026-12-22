import crypto from "node:crypto";
import type { WebhookDelivery } from "@oh-my-cursor/protocol";

const PRIVATE_IP_RE =
  /^(?:127\.|10\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|0\.|::1$|fc|fd|fe80)/i;

function parseAllowlist(): Set<string> {
  const raw = process.env.OH_MY_CURSOR_CALLBACK_ALLOWLIST ?? "";
  return new Set(
    raw
      .split(/[\s,]+/)
      .map((item) => item.trim().toLowerCase().replace(/\/+$/, ""))
      .filter(Boolean),
  );
}

export function validateCallbackUrl(raw: string): { ok: true; url: URL } | { ok: false; message: string } {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, message: "回调地址格式无效" };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, message: "回调地址仅支持 http/https" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, message: "回调地址不允许包含账号密码" };
  }
  const hostname = parsed.hostname.toLowerCase();
  const origin = parsed.origin.toLowerCase();
  const allowlist = parseAllowlist();
  if (allowlist.size === 0) {
    return { ok: false, message: "尚未配置 OH_MY_CURSOR_CALLBACK_ALLOWLIST 白名单" };
  }
  const allowed = allowlist.has(hostname) || allowlist.has(origin) || allowlist.has(parsed.host.toLowerCase());
  if (!allowed) {
    return { ok: false, message: "回调地址不在允许名单（OH_MY_CURSOR_CALLBACK_ALLOWLIST）中" };
  }
  if (
    hostname === "169.254.169.254" ||
    hostname === "metadata.google.internal" ||
    (PRIVATE_IP_RE.test(hostname) && !allowlist.has(hostname) && !allowlist.has(origin) && !allowlist.has(parsed.host.toLowerCase()))
  ) {
    return { ok: false, message: "禁止回调到元数据或未授权内网地址" };
  }
  return { ok: true, url: parsed };
}

export function signWebhookPayload(body: string, secret: string): string {
  const digest = crypto.createHmac("sha256", secret).update(body).digest("hex");
  return `sha256=${digest}`;
}

export interface DeliverWebhookOptions {
  url: string;
  event: string;
  payload: Record<string, unknown>;
  secret?: string;
  fetchImpl?: typeof fetch;
  delaysMs?: number[];
}

export async function deliverWebhook(options: DeliverWebhookOptions): Promise<WebhookDelivery> {
  const deliveryId = crypto.randomUUID();
  const checked = validateCallbackUrl(options.url);
  if (!checked.ok) {
    return {
      id: deliveryId,
      event: options.event,
      url: options.url,
      status: "failed",
      attempts: 0,
      lastError: checked.message,
      updatedAt: new Date().toISOString(),
    };
  }
  const body = JSON.stringify(options.payload);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-omc-event": options.event,
    "x-omc-delivery": deliveryId,
  };
  const secret = options.secret ?? process.env.OH_MY_CURSOR_WEBHOOK_SECRET ?? "";
  if (secret) {
    headers["x-omc-signature"] = signWebhookPayload(body, secret);
  }
  const fetcher = options.fetchImpl ?? fetch;
  const delays = options.delaysMs ?? [2000, 8000, 30_000];
  const maxAttempts = delays.length;
  let lastStatus: number | undefined;
  let lastError: string | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    timer.unref?.();
    try {
      const response = await fetcher(checked.url.toString(), {
        method: "POST",
        headers,
        body,
        redirect: "error",
        signal: controller.signal,
      });
      lastStatus = response.status;
      if (response.ok) {
        return {
          id: deliveryId,
          event: options.event,
          url: checked.url.toString(),
          status: "delivered",
          attempts: attempt,
          lastHttpStatus: response.status,
          updatedAt: new Date().toISOString(),
        };
      }
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : "回调请求失败";
    } finally {
      clearTimeout(timer);
    }
    if (attempt < maxAttempts) {
      const wait = delays[attempt - 1] ?? 1000;
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }

  return {
    id: deliveryId,
    event: options.event,
    url: checked.url.toString(),
    status: "failed",
    attempts: maxAttempts,
    lastHttpStatus: lastStatus,
    lastError: lastError ?? "投递失败",
    updatedAt: new Date().toISOString(),
  };
}
