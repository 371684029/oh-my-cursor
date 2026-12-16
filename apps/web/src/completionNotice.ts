export type CompletionTone = "done" | "error";

export interface CompletionNotice {
  sessionId: string;
  title: string;
  body: string;
  tone: CompletionTone;
}

export interface TurnEnd {
  sessionId: string;
  title: string;
  exitCode: number;
  stopped: boolean;
  failed: boolean;
}

/** Page-local notice when a turn ends out of view. A stop, or an open visible chat, stays quiet. */
export function completionNotice(turn: TurnEnd, watching: boolean): CompletionNotice | null {
  if (turn.stopped || watching) return null;
  const body = turn.title.trim() || "未命名";
  if (turn.failed || turn.exitCode !== 0) {
    return { sessionId: turn.sessionId, title: "对话未完成", body, tone: "error" };
  }
  return { sessionId: turn.sessionId, title: "对话已完成", body, tone: "done" };
}

/** Ids that were running and are absent from the latest health snapshot. */
export function droppedRunningIds(previous: readonly string[], next: readonly string[]): string[] {
  const still = new Set(next);
  return previous.filter((id) => !still.has(id));
}

/** System notification only when the browser was already allowed. Never requests permission. */
export function publishCompletion(notice: CompletionNotice): void {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    const item = new Notification(notice.title, { body: notice.body });
    item.onclick = () => {
      window.focus();
      item.close();
    };
  } catch {
    // The in-page banner remains when the browser rejects the notification.
  }
}
