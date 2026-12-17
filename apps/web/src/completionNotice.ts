import { noticeTitle, shouldSendNotice, type NotifyLevel } from "@oh-my-cursor/protocol";

export type CompletionTone = "done" | "error";

export interface CompletionNotice {
  sessionId: string;
  title: string;
  body: string;
  tone: CompletionTone;
  away: boolean;
  offerSystem: boolean;
}

export interface TurnEnd {
  sessionId: string;
  title: string;
  exitCode: number;
  stopped: boolean;
  failed: boolean;
}

export interface SystemNotice {
  sessionId: string;
  title: string;
  body: string;
  tag: string;
  requireInteraction: boolean;
}

const ASKED_KEY = "oh-my-cursor-system-notify-asked";

/** Page-local notice when a turn ends out of view. A stop, or an open visible chat, stays quiet. */
export function completionNotice(turn: TurnEnd, watching: boolean): Omit<CompletionNotice, "away" | "offerSystem"> | null {
  if (turn.stopped || watching) return null;
  const failed = turn.failed || turn.exitCode !== 0;
  const body = turn.title.trim() || "未命名";
  return {
    sessionId: turn.sessionId,
    title: noticeTitle(turn),
    body,
    tone: failed ? "error" : "done",
  };
}

export function browserLeft(visibility: string, focused: boolean): boolean {
  return visibility === "hidden" || !focused;
}

export function systemNotice(
  turn: TurnEnd,
  level: NotifyLevel,
  away: boolean,
  permission: string,
): SystemNotice | null {
  if (!away || permission !== "granted" || !shouldSendNotice(level, turn)) return null;
  const failed = turn.failed || turn.exitCode !== 0;
  return {
    sessionId: turn.sessionId,
    title: noticeTitle(turn),
    body: turn.title.trim() || "未命名",
    tag: turn.sessionId,
    requireInteraction: failed,
  };
}

export function offerSystemNotify(input: {
  away: boolean;
  permission: string;
  level: NotifyLevel;
  asked: boolean;
  failed: boolean;
}): boolean {
  const allowed = shouldSendNotice(input.level, {
    stopped: false,
    failed: input.failed,
    exitCode: input.failed ? 1 : 0,
  });
  return input.away && input.permission === "default" && !input.asked && allowed;
}

export function systemNotifyAsked(): boolean {
  try {
    return localStorage.getItem(ASKED_KEY) === "1";
  } catch {
    return false;
  }
}

export function markSystemNotifyAsked(): void {
  try {
    localStorage.setItem(ASKED_KEY, "1");
  } catch {
    // The banner still works when storage is unavailable.
  }
}

/** Ids that were running and are absent from the latest health snapshot. */
export function droppedRunningIds(previous: readonly string[], next: readonly string[]): string[] {
  const still = new Set(next);
  return previous.filter((id) => !still.has(id));
}

export function publishSystemNotice(notice: SystemNotice, open: (sessionId: string) => void): void {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
  try {
    const item = new Notification(notice.title, {
      body: notice.body,
      tag: notice.tag,
      requireInteraction: notice.requireInteraction,
    });
    item.onclick = () => {
      window.focus();
      open(notice.sessionId);
      item.close();
    };
  } catch {
    // The in-page banner remains when the browser rejects the notification.
  }
}
