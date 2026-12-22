import crypto from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { NextFunction, Request, Response } from "express";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function normalizeHostname(hostHeader: string): string {
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed) return "";
  if (trimmed.startsWith("[")) {
    const close = trimmed.indexOf("]");
    return close !== -1 ? trimmed.slice(0, close + 1) : trimmed;
  }
  const colon = trimmed.indexOf(":");
  return colon !== -1 ? trimmed.slice(0, colon) : trimmed;
}

function extraAllowedHosts(): Set<string> {
  const raw = process.env.OH_MY_CURSOR_ALLOWED_HOSTS ?? "";
  const hosts = new Set(
    raw
      .split(/[\s,]+/)
      .map((item) => normalizeHostname(item))
      .filter(Boolean),
  );
  const appUrl = (process.env.APP_URL ?? "").trim();
  if (appUrl) {
    try {
      const parsed = new URL(appUrl);
      const hostname = normalizeHostname(parsed.host);
      if (hostname) hosts.add(hostname);
    } catch {
      // Ignore malformed APP_URL values.
    }
  }
  return hosts;
}

function firstHeaderValue(value: string | string[] | undefined): string {
  if (!value) return "";
  const raw = Array.isArray(value) ? value[0] ?? "" : value;
  return raw.split(",")[0]?.trim() ?? "";
}

export function isLoopbackHost(hostHeader: string): boolean {
  return LOOPBACK_HOSTS.has(normalizeHostname(hostHeader));
}

export function isAllowedHost(req: Pick<IncomingMessage, "headers">): boolean {
  const host = firstHeaderValue(req.headers.host);
  if (!host) return false;
  if (isLoopbackHost(host)) return true;
  const hostname = normalizeHostname(host);
  // Client-supplied X-Forwarded-* is not a proxy. Preview hosts go in OH_MY_CURSOR_ALLOWED_HOSTS or APP_URL.
  return extraAllowedHosts().has(hostname);
}

export function isAllowedOrigin(req: Pick<IncomingMessage, "headers">): boolean {
  const originHeader = firstHeaderValue(req.headers.origin);
  if (!originHeader) return true;
  let originUrl: URL;
  try {
    originUrl = new URL(originHeader);
  } catch {
    return false;
  }
  if (originUrl.protocol !== "http:" && originUrl.protocol !== "https:") return false;

  const originHost = originUrl.host.toLowerCase();
  const originHostname = normalizeHostname(originHost);
  const host = firstHeaderValue(req.headers.host).toLowerCase();

  if (host && originHost === host) return true;

  // Permit local dev proxy (e.g. Vite on 127.0.0.1:5173 -> gateway on 127.0.0.1:38787).
  // Do not trust X-Forwarded-Host here: the browser can set it.
  if (isLoopbackHost(originHostname) && isLoopbackHost(host)) {
    return true;
  }

  return false;
}

export function hostAndOriginGuard(req: Request, res: Response, next: NextFunction): void {
  if (!isAllowedHost(req)) {
    res.status(403).json({ message: "不允许的访问主机" });
    return;
  }
  if (!SAFE_METHODS.has(req.method.toUpperCase()) && !isAllowedOrigin(req)) {
    res.status(403).json({ message: "不允许的跨站请求" });
    return;
  }
  next();
}

function digest(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

export function hasValidBearerToken(req: Pick<IncomingMessage, "headers">): boolean {
  const configured = (process.env.OH_MY_CURSOR_API_TOKEN ?? "").trim();
  if (!configured) return false;
  const auth = firstHeaderValue(req.headers.authorization);
  const match = /^Bearer\s+(.+)$/i.exec(auth);
  if (!match?.[1]) return false;
  return crypto.timingSafeEqual(digest(match[1].trim()), digest(configured));
}

export function apiV1AuthMode(): "loopback" | "loopback+bearer" {
  return (process.env.OH_MY_CURSOR_API_TOKEN ?? "").trim() ? "loopback+bearer" : "loopback";
}

function isSameOriginBrowserRequest(req: Request): boolean {
  const host = firstHeaderValue(req.headers.host).toLowerCase();
  const origin = firstHeaderValue(req.headers.origin);
  if (origin) {
    return isAllowedOrigin(req) && Boolean(host);
  }
  const referer = firstHeaderValue(req.headers.referer);
  if (!referer) return false;
  try {
    const refUrl = new URL(referer);
    const refHost = refUrl.host.toLowerCase();
    return Boolean(host) && (refHost === host || (isLoopbackHost(normalizeHostname(refHost)) && isLoopbackHost(host)));
  } catch {
    return false;
  }
}

export function apiV1Guard(req: Request, res: Response, next: NextFunction): void {
  if (!isAllowedHost(req)) {
    res.status(403).json({ message: "不允许的访问主机" });
    return;
  }
  const tokenConfigured = apiV1AuthMode() === "loopback+bearer";
  if (tokenConfigured) {
    if (hasValidBearerToken(req)) {
      res.locals.apiActor = "api";
      next();
      return;
    }
    if (isSameOriginBrowserRequest(req)) {
      res.locals.apiActor = "web";
      next();
      return;
    }
    res.status(401).json({ message: "需要有效的 API Bearer 令牌" });
    return;
  }
  if (!SAFE_METHODS.has(req.method.toUpperCase()) && !isAllowedOrigin(req)) {
    res.status(403).json({ message: "不允许的跨站请求" });
    return;
  }
  res.locals.apiActor = "api";
  next();
}
