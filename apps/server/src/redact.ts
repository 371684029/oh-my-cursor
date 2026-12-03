const DROPPED_KEYS = new Set([
  "apiKey",
  "api_key",
  "CURSOR_API_KEY",
  "CURSOR_API_KEYS",
  "authorization",
  "token",
]);

export function redact<T>(value: T, secret?: string | readonly string[]): T {
  const usable = (Array.isArray(secret) ? secret : secret ? [secret] : [])
    .filter((item): item is string => typeof item === "string" && item.length >= 8)
    .sort((a, b) => b.length - a.length);
  const walk = (current: unknown): unknown => {
    if (typeof current === "string") {
      let next = current;
      for (const item of usable) {
        if (next.includes(item)) next = next.split(item).join("[redacted]");
      }
      return next;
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
