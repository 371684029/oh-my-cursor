import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ConfigResponse, LogEntry, LogKind, LogSummary, SessionResponse } from "@oh-my-cursor/protocol";

export type StoredConfig = Omit<ConfigResponse, "keys">;

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function defaultHome(): string {
  return process.env.OH_MY_CURSOR_HOME ?? path.join(os.homedir(), ".oh-my-cursor");
}

export function isSessionId(value: string): boolean {
  return ID_RE.test(value);
}

export function commandExists(cmd: string): boolean {
  if (!cmd) return false;
  if (cmd.includes("/") || cmd.includes("\\")) {
    try {
      return fs.statSync(cmd).isFile();
    } catch {
      return false;
    }
  }
  return (process.env.PATH ?? "").split(path.delimiter).some((dir) => {
    try {
      return fs.statSync(path.join(dir, cmd)).isFile();
    } catch {
      return false;
    }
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
      return {
        workspaceRoot: typeof parsed?.workspaceRoot === "string" ? parsed.workspaceRoot : "",
        cursorBin: typeof parsed?.cursorBin === "string" ? parsed.cursorBin : "",
        model: typeof parsed?.model === "string" ? parsed.model : "",
        approval: "force",
      };
    },
    write(config: StoredConfig): void {
      fs.mkdirSync(home, { recursive: true });
      const next: StoredConfig = {
        workspaceRoot: config.workspaceRoot,
        cursorBin: config.cursorBin,
        model: config.model,
        approval: "force",
      };
      fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
    },
  };
}

export function sessionStore(home: string) {
  const dir = path.join(home, "sessions");
  const fileOf = (id: string) => path.join(dir, `${id}.json`);
  return {
    create(): SessionResponse {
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
      this.write(session);
      return session;
    },
    read(id: string): SessionResponse | null {
      if (!isSessionId(id)) return null;
      const parsed = readJson<SessionResponse>(fileOf(id));
      if (!parsed || parsed.id !== id || !Array.isArray(parsed.blocks)) return null;
      return parsed;
    },
    write(session: SessionResponse): void {
      fs.mkdirSync(dir, { recursive: true });
      const next = { ...session, updatedAt: new Date().toISOString() };
      fs.writeFileSync(fileOf(session.id), `${JSON.stringify(next)}\n`);
    },
    list(): SessionResponse[] {
      if (!fs.existsSync(dir)) return [];
      return fs
        .readdirSync(dir)
        .filter((name) => name.endsWith(".json"))
        .map((name) => this.read(name.slice(0, -".json".length)))
        .filter((session): session is SessionResponse => session !== null)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt));
    },
    remove(id: string): boolean {
      if (!isSessionId(id)) return false;
      const file = fileOf(id);
      if (!fs.existsSync(file)) return false;
      fs.unlinkSync(file);
      return true;
    },
  };
}

export function logStore(home: string) {
  const dir = path.join(home, "logs");
  const fileOf = (id: string) => path.join(dir, `${id}.jsonl`);
  return {
    append(id: string, entry: LogEntry): void {
      if (!isSessionId(id)) return;
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(fileOf(id), `${JSON.stringify(entry)}\n`);
    },
    read(id: string, kind?: LogKind): LogEntry[] {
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
    },
    list(titles: Map<string, string>): LogSummary[] {
      if (!fs.existsSync(dir)) return [];
      const rows: LogSummary[] = [];
      for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith(".jsonl")) continue;
        const id = name.slice(0, -".jsonl".length);
        if (!isSessionId(id)) continue;
        const entries = this.read(id);
        if (entries.length === 0) continue;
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
        rows.push({
          id,
          time: entries[0]?.time ?? "",
          status,
          title: titles.get(id) || entries[0]?.summary || "日志",
        });
      }
      return rows.sort((a, b) => (a.time < b.time ? 1 : -1));
    },
  };
}
