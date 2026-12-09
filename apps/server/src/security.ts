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

const AISTUDIO_PREVIEW_HOST_RE = /^ais-(?:dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i;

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
  if (AISTUDIO_PREVIEW_HOST_RE.test(hostname)) return true;
  // Client-supplied X-Forwarded-* is not a proxy. Preview hosts go in OH_MY_CURSOR_ALLOWED_HOSTS.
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

  // Permit local dev proxy (e.g. Vite on 127.0.0.1:5173 -> gateway on 127.0.0.1:8787).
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
