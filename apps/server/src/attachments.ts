import fs from "node:fs";
import path from "node:path";
import type { AttachmentMeta } from "@oh-my-cursor/protocol";
import { writeFileAtomic } from "./store.js";

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_PER_SESSION = 32;

interface StoredAttachment extends AttachmentMeta {
  sessionId: string;
  path: string;
}

interface IndexFile {
  items: StoredAttachment[];
}

export interface IncomingFile {
  buffer: Buffer;
  originalName: string;
  mediaType: string;
  bytes: number;
}

function displayName(name: string): string {
  const decoded = Buffer.from(name, "latin1").toString("utf8");
  const base = path.basename(decoded || name).replace(/[\0\r\n]/g, "").trim();
  return base.slice(0, 80) || "未命名文件";
}

export function attachmentStore(home: string) {
  const dir = path.join(home, "uploads");
  const indexPath = path.join(home, "uploads.json");

  function readIndex(): StoredAttachment[] {
    try {
      const parsed = JSON.parse(fs.readFileSync(indexPath, "utf8")) as IndexFile;
      return Array.isArray(parsed.items) ? parsed.items : [];
    } catch {
      return [];
    }
  }

  function writeIndex(items: StoredAttachment[]): void {
    writeFileAtomic(indexPath, `${JSON.stringify({ items }, null, 2)}\n`, 0o600);
  }

  return {
    save(sessionId: string, file: IncomingFile): { ok: true; meta: AttachmentMeta } | { ok: false; message: string } {
      if (!file.buffer.byteLength || file.bytes <= 0) return { ok: false, message: "文件无效" };
      if (file.bytes > MAX_BYTES || file.buffer.byteLength > MAX_BYTES) return { ok: false, message: "文件太大" };
      const mediaType = (file.mediaType || "application/octet-stream").split(";")[0]?.trim().toLowerCase() || "application/octet-stream";
      if (mediaType.startsWith("image/") && !IMAGE_TYPES.has(mediaType)) return { ok: false, message: "不支持的图片" };
      const items = readIndex();
      if (items.filter((item) => item.sessionId === sessionId).length >= MAX_PER_SESSION) {
        return { ok: false, message: "附件太多" };
      }
      const id = crypto.randomUUID();
      const stored = path.join(dir, id);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(stored, file.buffer, { mode: 0o600 });
      fs.chmodSync(stored, 0o600);
      const meta: AttachmentMeta = {
        id,
        name: displayName(file.originalName),
        kind: IMAGE_TYPES.has(mediaType) ? "image" : "file",
        mediaType,
        bytes: file.buffer.byteLength,
      };
      items.push({ ...meta, sessionId, path: stored });
      writeIndex(items);
      return { ok: true, meta };
    },
    get(id: string): StoredAttachment | null {
      return readIndex().find((item) => item.id === id) ?? null;
    },
    remove(id: string): boolean {
      const items = readIndex();
      const found = items.find((item) => item.id === id);
      if (!found) return false;
      fs.rmSync(found.path, { force: true });
      writeIndex(items.filter((item) => item.id !== id));
      return true;
    },
    removeBySession(sessionId: string): number {
      const items = readIndex();
      const removed = items.filter((item) => item.sessionId === sessionId);
      if (removed.length === 0) return 0;
      for (const item of removed) {
        fs.rmSync(item.path, { force: true });
      }
      writeIndex(items.filter((item) => item.sessionId !== sessionId));
      return removed.length;
    },
  };
}
