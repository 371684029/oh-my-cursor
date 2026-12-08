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
  return new Set(
    raw
      .split(/[\s,]+/)
      .map((item) => normalizeHostname(item))
      .filter(Boolean),
  );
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
  if (extraAllowedHosts().has(hostname)) return true;

  // Allow reverse-proxied preview environments (e.g. Cloud Run / AI Studio proxy)
  // where a trusted proxy sets X-Forwarded-Host / X-Forwarded-Proto matching Host.
  const forwardedHost = firstHeaderValue(req.headers["x-forwarded-host"]);
  const forwardedProto = firstHeaderValue(req.headers["x-forwarded-proto"]);
  if (forwardedHost && normalizeHostname(forwardedHost) === hostname) return true;
  if (forwardedProto && (forwardedProto === "https" || forwardedProto === "http") && req.headers["x-forwarded-for"]) {
    return true;
  }
  return false;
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
  const forwardedHost = firstHeaderValue(req.headers["x-forwarded-host"]).toLowerCase();

  if (host && originHost === host) return true;
  if (forwardedHost && originHost === forwardedHost) return true;

  // Permit local dev proxy (e.g. Vite on 127.0.0.1:5173 -> gateway on 127.0.0.1:8787)
  if (isLoopbackHost(originHostname) && (isLoopbackHost(host) || isLoopbackHost(forwardedHost))) {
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
