const STORAGE_KEY = "oh-my-cursor-recent-models";
const MAX = 3;

export function readRecentModels(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, MAX);
  } catch {
    return [];
  }
}

export function rememberModel(name: string): string[] {
  const trimmed = name.trim();
  if (!trimmed) return readRecentModels();
  const next = [trimmed, ...readRecentModels().filter((item) => item !== trimmed)].slice(0, MAX);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  return next;
}