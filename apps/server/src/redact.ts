const SECRET_KEYS = /^(api[-_]?key|apikey|secret|token|authorization|password|cursor_api_key)$/i;

export function redact<T>(value: T, secret: string): T {
  return walk(value, secret) as T;
}

function walk(value: unknown, secret: string): unknown {
  if (typeof value === "string") return scrub(value, secret);
  if (Array.isArray(value)) return value.map((item) => walk(item, secret));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEYS.test(key)) continue;
      out[key] = walk(inner, secret);
    }
    return out;
  }
  return value;
}

function scrub(text: string, secret: string): string {
  if (!secret) return text;
  return text.split(secret).join("[已隐藏]");
}
