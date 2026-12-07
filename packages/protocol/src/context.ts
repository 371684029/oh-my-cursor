const DEFAULT_LIMIT = 200_000;
const LARGE_LIMIT = 1_000_000;

export function contextLimit(model: string): number | null {
  const name = model.trim().toLowerCase();
  if (!name) return DEFAULT_LIMIT;
  if (name.startsWith("composer") || name.startsWith("claude")) return DEFAULT_LIMIT;
  if (name.startsWith("grok") || name.startsWith("cursor-grok")) return DEFAULT_LIMIT;
  if (name.startsWith("gpt") || name.startsWith("gemini")) return LARGE_LIMIT;
  return null;
}

export function contextPercent(model: string, inputTokens: number): number | null {
  const limit = contextLimit(model);
  if (!limit || inputTokens <= 0) return null;
  return Math.min(100, Math.round((inputTokens / limit) * 100));
}

export function formatContextShare(model: string, inputTokens: number): string {
  const limit = contextLimit(model);
  if (!limit || inputTokens <= 0) return "";
  const ratio = (inputTokens / limit) * 100;
  if (ratio >= 100) return "100%";
  if (ratio < 1) return "不足 1%";
  return `${Math.round(ratio)}%`;
}
