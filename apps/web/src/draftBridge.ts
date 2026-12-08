export const PENDING_DRAFT_KEY = "oh-my-cursor:pending-draft";

export function savePendingDraft(text: string): void {
  const cleaned = text.trim();
  if (!cleaned) return;
  try {
    localStorage.setItem(PENDING_DRAFT_KEY, text);
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
}

export function consumePendingDraft(): string {
  try {
    const value = localStorage.getItem(PENDING_DRAFT_KEY) ?? "";
    if (value) localStorage.removeItem(PENDING_DRAFT_KEY);
    return value;
  } catch {
    return "";
  }
}

export function mergeDraftText(existing: string, incoming: string): string {
  if (!incoming) return existing;
  if (!existing.trim()) return incoming;
  return `${existing.trimEnd()}\n\n${incoming}`;
}
