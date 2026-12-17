import { z } from "zod";

export const NOTIFY_LEVELS = ["off", "all", "failures"] as const;

export type NotifyLevel = (typeof NOTIFY_LEVELS)[number];

export interface NotifyTurn {
  stopped: boolean;
  failed: boolean;
  exitCode: number;
}

export function isNotifyLevel(value: unknown): value is NotifyLevel {
  return value === "off" || value === "all" || value === "failures";
}

export const notifyBodySchema = z.object({
  level: z.enum(NOTIFY_LEVELS),
  webhook: z.string().max(500).optional(),
  secret: z.string().max(200).optional(),
  clearWebhook: z.boolean().optional(),
  clearSecret: z.boolean().optional(),
});

/** Shared by the page, the system notification, and Feishu. A stop never sends. */
export function shouldSendNotice(level: NotifyLevel, turn: NotifyTurn): boolean {
  if (turn.stopped || level === "off") return false;
  if (level === "failures") return turn.failed || turn.exitCode !== 0;
  return true;
}

export function noticeTitle(turn: NotifyTurn): "对话已完成" | "对话未完成" {
  return turn.failed || turn.exitCode !== 0 ? "对话未完成" : "对话已完成";
}

export function feishuText(input: { title: string; turn: NotifyTurn; origin: string }): string {
  const title = input.title.trim() || "未命名";
  return `${noticeTitle(input.turn)}\n${title}\n${input.origin}`;
}

/** Accept only a Feishu custom-bot hook. Query strings and other hosts are dropped. */
export function feishuHook(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.hostname !== "open.feishu.cn" && url.hostname !== "open.larksuite.com") return null;
  const prefix = "/open-apis/bot/v2/hook/";
  if (!url.pathname.startsWith(prefix)) return null;
  const token = url.pathname.slice(prefix.length);
  if (!token || token.includes("/")) return null;
  return `${url.origin}${url.pathname}`;
}
