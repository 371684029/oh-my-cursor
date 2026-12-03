import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type AppConfig,
  type LogKind,
  type LogLine,
  type LogRun,
  type SessionState,
  sessionStatusLabel,
} from "@oh-my-cursor/protocol";

const defaultConfig = (): AppConfig => ({
  workspaceRoot: "",
  cursorBin: "",
  model: "",
  approval: "force",
});

export class RuntimeStore {
  readonly home: string;

  constructor(home: string) {
    this.home = home;
  }

  ensure(): void {
    fs.mkdirSync(path.join(this.home, "sessions"), { recursive: true });
    fs.mkdirSync(path.join(this.home, "logs"), { recursive: true });
    if (!fs.existsSync(this.configPath())) {
      fs.writeFileSync(this.configPath(), `${JSON.stringify(defaultConfig(), null, 2)}\n`);
    }
  }

  configPath(): string {
    return path.join(this.home, "config.json");
  }

  readConfig(): AppConfig {
    this.ensure();
    try {
      const parsed = JSON.parse(fs.readFileSync(this.configPath(), "utf8")) as Partial<AppConfig>;
      return {
        workspaceRoot: typeof parsed.workspaceRoot === "string" ? parsed.workspaceRoot : "",
        cursorBin: typeof parsed.cursorBin === "string" ? parsed.cursorBin : "",
        model: typeof parsed.model === "string" ? parsed.model : "",
        approval: "force",
      };
    } catch {
      return defaultConfig();
    }
  }

  writeConfig(config: AppConfig): void {
    this.ensure();
    const next: AppConfig = { ...config, approval: "force" };
    fs.writeFileSync(this.configPath(), `${JSON.stringify(next, null, 2)}\n`);
  }

  saveSession(session: SessionState): void {
    this.ensure();
    const file = path.join(this.home, "sessions", `${session.id}.json`);
    fs.writeFileSync(file, `${JSON.stringify(session, null, 2)}\n`);
  }

  readSession(id: string): SessionState | null {
    if (!isSafeId(id)) return null;
    const file = path.join(this.home, "sessions", `${id}.json`);
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, "utf8")) as SessionState;
  }

  listSessions(): SessionState[] {
    this.ensure();
    const dir = path.join(this.home, "sessions");
    return fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as SessionState)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  appendLog(id: string, draft: Omit<LogLine, "seq">): LogLine {
    this.ensure();
    const existing = this.readLog(id);
    const line: LogLine = { ...draft, seq: existing.length + 1 };
    fs.appendFileSync(path.join(this.home, "logs", `${id}.jsonl`), `${JSON.stringify(line)}\n`);
    return line;
  }

  readLog(id: string, kind?: LogKind): LogLine[] {
    if (!isSafeId(id)) return [];
    const file = path.join(this.home, "logs", `${id}.jsonl`);
    if (!fs.existsSync(file)) return [];
    const lines = fs
      .readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line) as LogLine);
    return kind ? lines.filter((line) => line.kind === kind) : lines;
  }

  listRuns(): LogRun[] {
    return this.listSessions()
      .filter((session) => session.prompt || session.status !== "idle")
      .map((session) => ({
        id: session.id,
        time: session.createdAt,
        status: sessionStatusLabel(session.status, session.exitCode),
        title: session.title || "新对话",
      }));
  }
}

export function runtimeHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.OH_MY_CURSOR_HOME || path.join(os.homedir(), ".oh-my-cursor");
}

function isSafeId(id: string): boolean {
  return /^[a-zA-Z0-9-]+$/.test(id);
}
