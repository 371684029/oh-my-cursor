import fs from "node:fs";
import path from "node:path";
import type { KeyHint } from "@oh-my-cursor/protocol";

export interface PoolKey {
  id: string;
  secret: string;
  source: "env" | "local";
}

interface LocalKey {
  id: string;
  secret: string;
}

const AUTH_FAILURE =
  /unauth|invalid api key|invalid token|authentication|forbidden|rate limit|too many requests|quota|billing|usage limit|\b401\b|\b403\b|\b429\b/i;

const MIN_LENGTH = 20;
const MAX_LOCAL = 12;
const MAX_POOL = 20;

export function isAuthFailure(text: string): boolean {
  return text.trim().length > 0 && AUTH_FAILURE.test(text);
}

export function hintOf(secret: string): string {
  return `••••${secret.slice(-4)}`;
}

function accept(secret: string): boolean {
  return secret.length >= MIN_LENGTH && secret.length <= 500 && !/\s/.test(secret);
}

function envSecrets(): string[] {
  const raw = [
    process.env.CURSOR_API_KEY ?? "",
    ...(process.env.CURSOR_API_KEYS ?? "").split(/[\s,]+/),
  ];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const secret = item.trim();
    if (!accept(secret) || seen.has(secret)) continue;
    seen.add(secret);
    out.push(secret);
  }
  return out;
}

function readLocal(home: string): LocalKey[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(home, "keys.json"), "utf8")) as { keys?: unknown };
    if (!Array.isArray(parsed.keys)) return [];
    return parsed.keys.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const id = "id" in item && typeof item.id === "string" ? item.id : "";
      const secret = "secret" in item && typeof item.secret === "string" ? item.secret : "";
      if (!id || id.startsWith("env-") || !accept(secret)) return [];
      return [{ id, secret }];
    });
  } catch {
    return [];
  }
}

function writeLocal(home: string, keys: LocalKey[]): void {
  fs.mkdirSync(home, { recursive: true });
  const file = path.join(home, "keys.json");
  fs.writeFileSync(file, `${JSON.stringify({ keys }, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

export class KeyPool {
  private preferred = 0;

  constructor(private readonly home: string) {}

  list(): PoolKey[] {
    const seen = new Set<string>();
    const all: PoolKey[] = [];
    envSecrets().forEach((secret, index) => {
      seen.add(secret);
      all.push({ id: `env-${index}`, secret, source: "env" });
    });
    for (const item of readLocal(this.home)) {
      if (seen.has(item.secret)) continue;
      seen.add(item.secret);
      all.push({ id: item.id, secret: item.secret, source: "local" });
    }
    return all.slice(0, MAX_POOL);
  }

  hints(): KeyHint[] {
    return this.list().map(({ id, secret, source }) => ({ id, hint: hintOf(secret), source }));
  }

  secrets(): string[] {
    return this.list().map((item) => item.secret);
  }

  order(): PoolKey[] {
    const all = this.list();
    if (all.length === 0) return [];
    const start = ((this.preferred % all.length) + all.length) % all.length;
    return [...all.slice(start), ...all.slice(0, start)];
  }

  preferId(id: string): void {
    const index = this.list().findIndex((item) => item.id === id);
    if (index >= 0) this.preferred = index;
  }

  add(token: string): { ok: true; hint: KeyHint } | { ok: false; message: string } {
    const secret = token.trim();
    if (!accept(secret)) return { ok: false, message: "密钥无效" };
    if (this.list().some((item) => item.secret === secret)) return { ok: false, message: "密钥已存在" };
    const local = readLocal(this.home);
    if (local.length >= MAX_LOCAL) return { ok: false, message: "密钥太多" };
    const id = crypto.randomUUID();
    local.push({ id, secret });
    writeLocal(this.home, local);
    return { ok: true, hint: { id, hint: hintOf(secret), source: "local" } };
  }

  remove(id: string): { ok: true } | { ok: false; status: number; message: string } {
    if (id.startsWith("env-")) {
      return { ok: false, status: 400, message: "环境变量里的密钥请在启动环境里修改" };
    }
    const local = readLocal(this.home);
    const next = local.filter((item) => item.id !== id);
    if (next.length === local.length) return { ok: false, status: 404, message: "找不到密钥" };
    writeLocal(this.home, next);
    return { ok: true };
  }
}
