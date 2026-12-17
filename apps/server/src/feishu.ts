import crypto from "node:crypto";
import { feishuHook, feishuText, shouldSendNotice, type NotifyLevel, type NotifyTurn } from "@oh-my-cursor/protocol";

export function feishuSign(timestamp: string, secret: string): string {
  return crypto.createHmac("sha256", `${timestamp}\n${secret}`).update("").digest("base64");
}

export async function postFeishu(options: {
  webhook: string;
  secret: string;
  text: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}): Promise<void> {
  const hook = feishuHook(options.webhook);
  if (!hook) throw new Error("飞书地址无效");
  const body: Record<string, unknown> = {
    msg_type: "text",
    content: { text: options.text },
  };
  if (options.secret.trim()) {
    const timestamp = String(Math.floor((options.now?.() ?? Date.now()) / 1000));
    body.timestamp = timestamp;
    body.sign = feishuSign(timestamp, options.secret.trim());
  }
  const response = await (options.fetchImpl ?? fetch)(hook, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`飞书返回 ${response.status}`);
}

export function localOrigin(): string {
  const port = Number(process.env.PORT) || 3000;
  return `http://127.0.0.1:${port}/`;
}

export function feishuBody(title: string, turn: NotifyTurn): string {
  return feishuText({ title, turn, origin: localOrigin() });
}

export function wantsFeishu(level: NotifyLevel, turn: NotifyTurn, webhook: string): boolean {
  return Boolean(feishuHook(webhook)) && shouldSendNotice(level, turn);
}
