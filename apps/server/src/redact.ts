const DROPPED_KEYS = new Set(["apiKey", "api_key", "CURSOR_API_KEY", "authorization"]);

export function redact<T>(value: T, secret: string | undefined): T {
  const usable = secret && secret.length >= 8 ? secret : undefined;
  const walk = (current: unknown): unknown => {
    if (typeof current === "string") {
      if (!usable || !current.includes(usable)) return current;
      return current.split(usable).join("[redacted]");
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
