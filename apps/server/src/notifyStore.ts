import fs from "node:fs";
import path from "node:path";
import { feishuHook, isNotifyLevel, type NotifyLevel } from "@oh-my-cursor/protocol";
import { writeFileAtomic } from "./store.js";

export interface StoredNotify {
  level: NotifyLevel;
  webhook: string;
  secret: string;
}

export interface NotifyPublic {
  level: NotifyLevel;
  webhookConfigured: boolean;
  secretConfigured: boolean;
}

const empty = (): StoredNotify => ({ level: "all", webhook: "", secret: "" });

export function notifyStore(home: string) {
  const file = path.join(home, "notify.json");

  function read(): StoredNotify {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<StoredNotify>;
      const webhook = typeof parsed.webhook === "string" ? feishuHook(parsed.webhook) ?? "" : "";
      return {
        level: isNotifyLevel(parsed.level) ? parsed.level : "all",
        webhook,
        secret: typeof parsed.secret === "string" ? parsed.secret : "",
      };
    } catch {
      return empty();
    }
  }

  function write(next: StoredNotify): void {
    writeFileAtomic(file, `${JSON.stringify(next)}\n`, 0o600);
  }

  return {
    read,
    publish(): NotifyPublic {
      const stored = read();
      return {
        level: stored.level,
        webhookConfigured: Boolean(stored.webhook),
        secretConfigured: Boolean(stored.secret.trim()),
      };
    },
    secrets(): string[] {
      const stored = read();
      return [stored.webhook, stored.secret].filter((item) => item.length >= 8);
    },
    save(input: { level: NotifyLevel; webhook?: string; secret?: string; clearWebhook?: boolean; clearSecret?: boolean }): StoredNotify {
      const current = read();
      let webhook = current.webhook;
      if (input.clearWebhook) webhook = "";
      else if (input.webhook !== undefined) {
        const trimmed = input.webhook.trim();
        if (!trimmed) webhook = "";
        else {
          const hook = feishuHook(trimmed);
          if (!hook) throw new Error("飞书地址无效");
          webhook = hook;
        }
      }
      let secret = current.secret;
      if (input.clearSecret) secret = "";
      else if (input.secret !== undefined) secret = input.secret.trim();
      const next = { level: input.level, webhook, secret };
      write(next);
      return next;
    },
  };
}
