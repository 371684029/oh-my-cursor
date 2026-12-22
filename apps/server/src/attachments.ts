import fs from "node:fs";
import path from "node:path";
import type { AttachmentMeta } from "@oh-my-cursor/protocol";
import { writeFileAtomic } from "./store.js";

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

export function sniffImageType(header: Buffer): "image/png" | "image/jpeg" | "image/gif" | "image/webp" | null {
  if (header.length >= 8 && header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47) {
    return "image/png";
  }
  if (header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return "image/jpeg";
  if (header.length >= 6) {
    const sig = header.subarray(0, 6).toString("ascii");
    if (sig === "GIF87a" || sig === "GIF89a") return "image/gif";
  }
  if (
    header.length >= 12 &&
    header.subarray(0, 4).toString("ascii") === "RIFF" &&
    header.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export function attachmentResponseHeaders(
  filePath: string,
  downloadName: string,
): { contentType: string; disposition?: string } {
  const header = Buffer.alloc(16);
  const fd = fs.openSync(filePath, "r");
  try {
    fs.readSync(fd, header, 0, header.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  const image = sniffImageType(header);
  if (image) return { contentType: image };
  const safe = downloadName.replace(/["\r\n\\]/g, "").trim() || "download";
  return { contentType: "application/octet-stream", disposition: `attachment; filename="${safe}"` };
}

function displayName(name: string): string {
  const decoded = Buffer.from(name, "latin1").toString("utf8");
  const base = path.basename(decoded || name).replace(/[\0\r\n]/g, "").trim();
  return base.slice(0, 80) || "未命名文件";
}

export function attachmentStore(home: string) {
  const dir = path.join(home, "uploads");
  const indexPath = path.join(home, "uploads.json");

  let cachedItems: StoredAttachment[] | null = null;

  function loadIndex(): StoredAttachment[] {
    if (cachedItems !== null) return cachedItems;
    try {
      const parsed = JSON.parse(fs.readFileSync(indexPath, "utf8")) as IndexFile;
      cachedItems = Array.isArray(parsed.items) ? parsed.items : [];
    } catch {
      cachedItems = [];
    }
    return cachedItems;
  }

  function writeIndex(items: StoredAttachment[]): void {
    cachedItems = items;
    writeFileAtomic(indexPath, `${JSON.stringify({ items }, null, 2)}\n`, 0o600);
  }

  return {
    save(sessionId: string, file: IncomingFile): { ok: true; meta: AttachmentMeta } | { ok: false; message: string } {
      if (!file.buffer.byteLength || file.bytes <= 0) return { ok: false, message: "文件无效" };
      if (file.bytes > MAX_BYTES || file.buffer.byteLength > MAX_BYTES) return { ok: false, message: "文件太大" };
      const claimed =
        (file.mediaType || "application/octet-stream").split(";")[0]?.trim().toLowerCase() || "application/octet-stream";
      const sniffed = sniffImageType(file.buffer.subarray(0, 16));
      if (!sniffed && claimed.startsWith("image/")) return { ok: false, message: "不支持的图片" };
      const mediaType = sniffed ?? claimed;
      const items = loadIndex();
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
        kind: sniffed ? "image" : "file",
        mediaType,
        bytes: file.buffer.byteLength,
      };
      writeIndex([...items, { ...meta, sessionId, path: stored }]);
      return { ok: true, meta };
    },
    get(id: string): StoredAttachment | null {
      const found = loadIndex().find((item) => item.id === id);
      return found ? { ...found } : null;
    },
    remove(id: string): boolean {
      const items = loadIndex();
      const found = items.find((item) => item.id === id);
      if (!found) return false;
      fs.rmSync(found.path, { force: true });
      writeIndex(items.filter((item) => item.id !== id));
      return true;
    },
    removeBySession(sessionId: string): number {
      const items = loadIndex();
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
