const LIMITS: Record<string, number> = {
  composer: 200_000,
  "gpt-4.1": 1_000_000,
  "claude-4-sonnet": 200_000,
  "claude-4.5-sonnet": 200_000,
};

const DEFAULT_LIMIT = 200_000;

export function contextLimit(model: string): number | null {
  const name = model.trim().toLowerCase();
  if (!name) return DEFAULT_LIMIT;
  return LIMITS[name] ?? null;
}

export function contextPercent(model: string, inputTokens: number): number | null {
  const limit = contextLimit(model);
  if (!limit || inputTokens <= 0) return null;
  return Math.min(100, Math.round((inputTokens / limit) * 100));
}
