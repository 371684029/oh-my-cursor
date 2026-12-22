const DROPPED_KEYS = new Set([
  "apiKey",
  "api_key",
  "CURSOR_API_KEY",
  "CURSOR_API_KEYS",
  "OH_MY_CURSOR_API_TOKEN",
  "OH_MY_CURSOR_WEBHOOK_SECRET",
  "authorization",
  "token",
]);

const SECRET_PATTERNS: Array<{ re: RegExp; replacement: string }> = [
  // Private key blocks
  { re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, replacement: "[redacted-private-key]" },
  // Bearer tokens in headers/logs
  { re: /\b(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, replacement: "$1[redacted]" },
  // Common provider/platform token prefixes
  { re: /\b(sk-[A-Za-z0-9_-]{16,})\b/g, replacement: "[redacted]" },
  { re: /\b(gh[pousr]_[A-Za-z0-9]{20,})\b/g, replacement: "[redacted]" },
  { re: /\b(github_pat_[A-Za-z0-9_]{20,})\b/g, replacement: "[redacted]" },
  { re: /\b(AKIA[0-9A-Z]{16})\b/g, replacement: "[redacted]" },
  { re: /\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/g, replacement: "[redacted]" },
  { re: /\b(AIza[0-9A-Za-z\-_]{35})\b/g, replacement: "[redacted]" },
  // Common env/key-value password assignments
  {
    re: /\b((?:PASSWORD|PASSWD|SECRET|API_KEY|API_SECRET|ACCESS_TOKEN|AUTH_TOKEN|PRIVATE_KEY|DATABASE_URL)\s*[=:]\s*["']?)([^\s"'`\r\n]{6,})/gi,
    replacement: "$1[redacted]",
  },
];

export function redactTextPatterns(input: string): string {
  let next = input;
  for (const { re, replacement } of SECRET_PATTERNS) {
    next = next.replace(re, replacement);
  }
  return next;
}

export function redact<T>(value: T, secret?: string | readonly string[], options?: { patterns?: boolean }): T {
  const usable = (Array.isArray(secret) ? secret : secret ? [secret] : [])
    .filter((item): item is string => typeof item === "string" && item.length >= 8)
    .sort((a, b) => b.length - a.length);
  const usePatterns = options?.patterns === true;
  const walk = (current: unknown): unknown => {
    if (typeof current === "string") {
      let next = current;
      for (const item of usable) {
        if (next.includes(item)) next = next.split(item).join("[redacted]");
      }
      return usePatterns ? redactTextPatterns(next) : next;
    }
    if (Array.isArray(current)) return current.map(walk);
    if (current && typeof current === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, nested] of Object.entries(current)) {
        if (DROPPED_KEYS.has(key)) continue;
        out[key] = walk(nested);
      }
      return out;
    }
    return current;
  };
  return walk(value) as T;
}

export function redactSnapshot<T>(value: T, secret?: string | readonly string[]): T {
  return redact(value, secret, { patterns: true });
}
