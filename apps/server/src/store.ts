import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ConfigResponse, LogEntry, LogKind, LogSummary, SessionResponse, SessionSummary } from "@oh-my-cursor/protocol";
import { normalizeAgentConfig } from "./agentRegistry.js";

export type StoredConfig = Omit<ConfigResponse, "keys">;

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_FLUSH_DELAY_MS = 250;

export function defaultHome(): string {
  return process.env.OH_MY_CURSOR_HOME ?? path.join(os.homedir(), ".oh-my-cursor");
}

export function isSessionId(value: string): boolean {
  return ID_RE.test(value);
}

export function writeFileAtomic(filePath: string, content: string, mode?: number): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`);
  try {
    fs.writeFileSync(tmp, content, mode !== undefined ? { mode } : undefined);
    if (mode !== undefined) {
      try {
        fs.chmodSync(tmp, mode);
      } catch {
        // Ignore chmod failure on platforms that don't support POSIX modes.
      }
    }
    fs.renameSync(tmp, filePath);
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // Ignore cleanup failure.
    }
    throw error;
  }
}

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    if (process.platform !== "win32") {
      fs.accessSync(filePath, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

export function commandExists(cmd: string): boolean {
  if (!cmd) return false;
  if (cmd.includes("/") || cmd.includes("\\")) {
    return isExecutableFile(cmd);
  }
  const exts =
    process.platform === "win32"
      ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM")
          .split(";")
          .filter(Boolean)
          .map((ext) => ext.toLowerCase())
      : [""];
  return (process.env.PATH ?? "").split(path.delimiter).some((dir) => {
    if (!dir) return false;
    if (isExecutableFile(path.join(dir, cmd))) return true;
    if (process.platform === "win32") {
      return exts.some((ext) => isExecutableFile(path.join(dir, `${cmd}${ext}`)));
    }
    return false;
  });
}

export function validateWorkspace(input: string): string | null {
  if (!input || !path.isAbsolute(input)) return null;
  try {
    const resolved = fs.realpathSync(input);
    return fs.statSync(resolved).isDirectory() ? resolved : null;
  } catch {
    return null;
  }
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

export function configStore(home: string) {
  const file = path.join(home, "config.json");
  return {
    read(): StoredConfig {
      const parsed = readJson<Partial<StoredConfig>>(file);
      const normalized = normalizeAgentConfig(parsed ?? {});
      return {
        workspaceRoot: typeof parsed?.workspaceRoot === "string" ? parsed.workspaceRoot : "",
        agentId: normalized.agentId,
        cursorBin: normalized.cursorBin,
        model: typeof parsed?.model === "string" ? parsed.model : "",
        approval: "force",
      };
    },
    write(config: StoredConfig): void {
      const normalized = normalizeAgentConfig(config);
      const next: StoredConfig = {
        workspaceRoot: config.workspaceRoot,
        agentId: normalized.agentId,
        cursorBin: normalized.cursorBin,
        model: config.model,
        approval: "force",
      };
      writeFileAtomic(file, `${JSON.stringify(next, null, 2)}\n`, 0o600);
    },
  };
}

function toSummary(session: SessionResponse): SessionSummary {
  return {
    id: session.id,
    title: session.title,
    cwd: session.cwd,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    status: session.status,
  };
}

export function sessionStore(home: string) {
  const dir = path.join(home, "sessions");
  const indexFile = path.join(home, "sessions-index.json");
  const fileOf = (id: string) => path.join(dir, `${id}.json`);
  const cache = new Map<string, SessionResponse>();
  const summaries = new Map<string, SessionSummary>();
  const dirty = new Map<string, ReturnType<typeof setTimeout>>();
  let indexLoaded = false;
  let indexTimer: ReturnType<typeof setTimeout> | undefined;

  function persistIndex(): void {
    if (indexTimer) {
      clearTimeout(indexTimer);
      indexTimer = undefined;
    }
    const items = [...summaries.values()].sort(
      (a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt),
    );
    writeFileAtomic(indexFile, `${JSON.stringify({ items }, null, 2)}\n`, 0o600);
  }

  function scheduleIndex(): void {
    if (indexTimer) return;
    indexTimer = setTimeout(() => {
      indexTimer = undefined;
      persistIndex();
    }, SESSION_FLUSH_DELAY_MS);
    indexTimer.unref?.();
  }

  function loadIndex(): void {
    if (indexLoaded) return;
    indexLoaded = true;
    const saved = readJson<{ items?: SessionSummary[] }>(indexFile);
    if (saved && Array.isArray(saved.items)) {
      let valid = true;
      for (const item of saved.items) {
        if (!item || !isSessionId(item.id) || !fs.existsSync(fileOf(item.id))) {
          valid = false;
          break;
        }
        summaries.set(item.id, item);
      }
      if (valid && fs.existsSync(dir)) {
        const diskIds = fs
          .readdirSync(dir)
          .filter((name) => name.endsWith(".json"))
          .map((name) => name.slice(0, -".json".length))
          .filter(isSessionId);
        if (diskIds.length === summaries.size) return;
      } else if (valid && !fs.existsSync(dir) && summaries.size === 0) {
        return;
      }
      summaries.clear();
    }
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith(".json")) continue;
      const id = name.slice(0, -".json".length);
      if (!isSessionId(id)) continue;
      const parsed = readJson<SessionResponse>(fileOf(id));
      if (!parsed || parsed.id !== id || !Array.isArray(parsed.blocks)) continue;
      summaries.set(id, toSummary(parsed));
    }
    if (summaries.size > 0) persistIndex();
  }

  function writeToDisk(session: SessionResponse, flushIndexNow = false): void {
    writeFileAtomic(fileOf(session.id), `${JSON.stringify(session)}\n`, 0o600);
    summaries.set(session.id, toSummary(session));
    if (flushIndexNow) persistIndex();
    else scheduleIndex();
  }

  function flush(id?: string): void {
    if (id) {
      const timer = dirty.get(id);
      if (timer) {
        clearTimeout(timer);
        dirty.delete(id);
      }
      const cached = cache.get(id);
      if (cached) writeToDisk(cached, true);
      else if (indexTimer) persistIndex();
      return;
    }
    for (const [dirtyId, timer] of dirty.entries()) {
      clearTimeout(timer);
      dirty.delete(dirtyId);
      const cached = cache.get(dirtyId);
      if (cached) writeToDisk(cached, false);
    }
    if (indexTimer || indexLoaded) persistIndex();
  }

  return {
    create(): SessionResponse {
      loadIndex();
      const now = new Date().toISOString();
      const session: SessionResponse = {
        id: crypto.randomUUID(),
        title: "未命名",
        cwd: "",
        createdAt: now,
        updatedAt: now,
        status: "idle",
        blocks: [],
      };
      this.write(session, { immediate: true });
      return session;
    },
    read(id: string): SessionResponse | null {
      if (!isSessionId(id)) return null;
      const cached = cache.get(id);
      if (cached) return cached;
      const parsed = readJson<SessionResponse>(fileOf(id));
      if (!parsed || parsed.id !== id || !Array.isArray(parsed.blocks)) return null;
      cache.set(id, parsed);
      return parsed;
    },
    write(session: SessionResponse, options: { immediate?: boolean } = {}): void {
      loadIndex();
      const immediate = options.immediate ?? true;
      session.updatedAt = new Date().toISOString();
      cache.set(session.id, session);
      summaries.set(session.id, toSummary(session));
      if (immediate) {
        flush(session.id);
        return;
      }
      if (!dirty.has(session.id)) {
        const timer = setTimeout(() => {
          dirty.delete(session.id);
          const latest = cache.get(session.id);
          if (latest) writeToDisk(latest);
        }, SESSION_FLUSH_DELAY_MS);
        timer.unref?.();
        dirty.set(session.id, timer);
      }
    },
    flush,
    flushAll(): void {
      flush();
    },
    list(): SessionSummary[] {
      loadIndex();
      return [...summaries.values()].sort(
        (a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt),
      );
    },
    remove(id: string): boolean {
      loadIndex();
      if (!isSessionId(id)) return false;
      const timer = dirty.get(id);
      if (timer) {
        clearTimeout(timer);
        dirty.delete(id);
      }
      cache.delete(id);
      const existed = summaries.delete(id);
      const file = fileOf(id);
      const fileExisted = fs.existsSync(file);
      if (fileExisted) fs.unlinkSync(file);
      if (existed || fileExisted) {
        persistIndex();
        return true;
      }
      return false;
    },
    recoverRunning(): number {
      loadIndex();
      let recovered = 0;
      for (const summary of summaries.values()) {
        if (summary.status !== "running") continue;
        const session = this.read(summary.id);
        if (!session) continue;
        session.status = "error";
        this.write(session, { immediate: true });
        recovered += 1;
      }
      return recovered;
    },
  };
}

function summarizeLogEntries(id: string, entries: LogEntry[]): Omit<LogSummary, "title"> & { fallbackTitle: string } {
  const exitEntry = [...entries].reverse().find((entry) => {
    const raw = entry.raw;
    return Boolean(raw && typeof raw === "object" && "exitCode" in raw);
  });
  const exitCode =
    exitEntry && exitEntry.raw && typeof exitEntry.raw === "object"
      ? (exitEntry.raw as { exitCode?: unknown }).exitCode
      : undefined;
  const status: LogSummary["status"] =
    typeof exitCode !== "number" ? "进行中" : exitCode === 0 ? "已完成" : "失败";
  return {
    id,
    time: entries[0]?.time ?? "",
    status,
    fallbackTitle: entries[0]?.summary || "日志",
  };
}

interface LogIndexItem {
  id: string;
  time: string;
  status: LogSummary["status"];
  fallbackTitle: string;
  size: number;
  mtimeMs: number;
}

export function logStore(home: string) {
  const dir = path.join(home, "logs");
  const indexFile = path.join(home, "logs-index.json");
  const fileOf = (id: string) => path.join(dir, `${id}.jsonl`);
  const summaryCache = new Map<string, LogIndexItem>();
  let indexLoaded = false;
  let indexTimer: ReturnType<typeof setTimeout> | undefined;

  function loadIndex(): void {
    if (indexLoaded) return;
    indexLoaded = true;
    const saved = readJson<{ items?: LogIndexItem[] }>(indexFile);
    if (!saved || !Array.isArray(saved.items)) return;
    for (const item of saved.items) {
      if (!item || !isSessionId(item.id) || typeof item.size !== "number" || typeof item.mtimeMs !== "number") continue;
      summaryCache.set(item.id, item);
    }
  }

  function persistIndex(): void {
    writeFileAtomic(indexFile, `${JSON.stringify({ items: [...summaryCache.values()] })}\n`, 0o600);
  }

  function scheduleIndex(): void {
    if (indexTimer) return;
    indexTimer = setTimeout(() => {
      indexTimer = undefined;
      persistIndex();
    }, SESSION_FLUSH_DELAY_MS);
    indexTimer.unref?.();
  }

  function read(id: string, kind?: LogKind): LogEntry[] {
    if (!isSessionId(id) || !fs.existsSync(fileOf(id))) return [];
    const entries = fs
      .readFileSync(fileOf(id), "utf8")
      .split("\n")
      .filter(Boolean)
      .flatMap((line) => {
        try {
          return [JSON.parse(line) as LogEntry];
        } catch {
          return [];
        }
      });
    return kind ? entries.filter((entry) => entry.kind === kind) : entries;
  }

  function refreshFromDisk(id: string): void {
    const entries = read(id);
    if (entries.length === 0) {
      summaryCache.delete(id);
      return;
    }
    let stat: fs.Stats;
    try {
      stat = fs.statSync(fileOf(id));
    } catch {
      summaryCache.delete(id);
      return;
    }
    const summarized = summarizeLogEntries(id, entries);
    summaryCache.set(id, {
      id: summarized.id,
      time: summarized.time,
      status: summarized.status,
      fallbackTitle: summarized.fallbackTitle,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
    });
  }

  return {
    append(id: string, entry: LogEntry): void {
      if (!isSessionId(id)) return;
      loadIndex();
      fs.mkdirSync(dir, { recursive: true });
      const file = fileOf(id);
      if (!fs.existsSync(file)) fs.writeFileSync(file, "", { mode: 0o600 });
      fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
      try {
        fs.chmodSync(file, 0o600);
      } catch {
        // Ignore chmod failure on platforms that don't support POSIX modes.
      }
      const stat = fs.statSync(file);
      const existing = summaryCache.get(id);
      const raw = entry.raw;
      const hasExit = Boolean(raw && typeof raw === "object" && "exitCode" in raw);
      const exitCode = hasExit ? (raw as { exitCode?: unknown }).exitCode : undefined;
      const nextStatus: LogSummary["status"] =
        typeof exitCode === "number" ? (exitCode === 0 ? "已完成" : "失败") : (existing?.status ?? "进行中");
      summaryCache.set(id, {
        id,
        time: existing?.time || entry.time,
        status: nextStatus,
        fallbackTitle: existing?.fallbackTitle || entry.summary || "日志",
        size: stat.size,
        mtimeMs: stat.mtimeMs,
      });
      if (typeof exitCode === "number") {
        if (indexTimer) {
          clearTimeout(indexTimer);
          indexTimer = undefined;
        }
        persistIndex();
      } else {
        scheduleIndex();
      }
    },
    read,
    remove(id: string): void {
      if (!isSessionId(id)) return;
      loadIndex();
      summaryCache.delete(id);
      const file = fileOf(id);
      if (fs.existsSync(file)) fs.unlinkSync(file);
      if (indexTimer) {
        clearTimeout(indexTimer);
        indexTimer = undefined;
      }
      persistIndex();
    },
    flush(): void {
      if (indexTimer) {
        clearTimeout(indexTimer);
        indexTimer = undefined;
      }
      if (indexLoaded) persistIndex();
    },
    list(titles: Map<string, string>): LogSummary[] {
      loadIndex();
      let repaired = false;
      if (fs.existsSync(dir)) {
        const seen = new Set<string>();
        for (const name of fs.readdirSync(dir)) {
          if (!name.endsWith(".jsonl")) continue;
          const id = name.slice(0, -".jsonl".length);
          if (!isSessionId(id)) continue;
          seen.add(id);
          let stat: fs.Stats;
          try {
            stat = fs.statSync(fileOf(id));
          } catch {
            continue;
          }
          const cached = summaryCache.get(id);
          if (!cached || cached.size !== stat.size || cached.mtimeMs !== stat.mtimeMs) {
            refreshFromDisk(id);
            repaired = true;
          }
        }
        for (const id of [...summaryCache.keys()]) {
          if (!seen.has(id)) {
            summaryCache.delete(id);
            repaired = true;
          }
        }
      } else if (summaryCache.size > 0) {
        summaryCache.clear();
        repaired = true;
      }
      if (repaired) persistIndex();
      const rows: LogSummary[] = [];
      for (const item of summaryCache.values()) {
        rows.push({
          id: item.id,
          time: item.time,
          status: item.status,
          title: titles.get(item.id) || item.fallbackTitle,
        });
      }
      return rows.sort((a, b) => (a.time < b.time ? 1 : -1));
    },
  };
}
