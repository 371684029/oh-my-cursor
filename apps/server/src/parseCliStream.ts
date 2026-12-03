import type { AgentEvent, FileOp, LogKind } from "@oh-my-cursor/protocol";

export type ParsedLog = {
  kind: LogKind;
  summary: string;
  raw: unknown;
};

export type ParsedLine = {
  events: AgentEvent[];
  log: ParsedLog | null;
  cliSessionId?: string;
  cliModel?: string;
  resultFailed?: boolean;
};

const PATH_KEYS = new Set([
  "path",
  "file_path",
  "filePath",
  "target_file",
  "targetPath",
]);

export function parseCliLine(line: string): ParsedLine {
  const trimmed = line.trim();
  if (!trimmed) return { events: [], log: null };
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return {
      events: [],
      log: { kind: "error", summary: "无法解析输出", raw: { line: trimmed.slice(0, 500) } },
    };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { events: [], log: { kind: "error", summary: "无法解析输出", raw } };
  }
  const obj = raw as Record<string, unknown>;
  const type = typeof obj.type === "string" ? obj.type : "";

  if (type === "system") {
    const subtype = stringField(obj, "subtype");
    const sessionId = stringField(obj, "session_id");
    const model = stringField(obj, "model");
    return {
      events: [],
      log: {
        kind: "system",
        summary: subtype === "init" ? "已启动" : "系统",
        raw,
      },
      cliSessionId: subtype === "init" ? sessionId : undefined,
      cliModel: subtype === "init" ? model : undefined,
    };
  }

  if (type === "assistant") {
    const text = assistantText(obj);
    const incremental = obj.timestamp_ms != null && !hasModelCall(obj);
    const events: AgentEvent[] = [];
    if (incremental && text) events.push({ type: "assistant.delta", text });
    const summary = incremental ? clip(text) : "重复内容已忽略";
    return { events, log: { kind: "assistant", summary, raw } };
  }

  if (type === "tool_call") {
    return parseToolCall(obj, raw);
  }

  if (type === "result") {
    const subtype = stringField(obj, "subtype");
    const failed = subtype === "error" || subtype === "failure";
    return {
      events: [],
      log: { kind: "result", summary: failed ? "运行失败" : "运行结束", raw },
      resultFailed: failed,
    };
  }

  if (type === "user") {
    return { events: [], log: { kind: "system", summary: "收到提示", raw } };
  }

  return { events: [], log: { kind: "system", summary: type || "输出", raw } };
}

function parseToolCall(obj: Record<string, unknown>, raw: unknown): ParsedLine {
  const subtype = stringField(obj, "subtype");
  const callId = stringField(obj, "call_id") || stringField(obj, "tool_call_id") || "tool";
  const { name, body } = toolIdentity(obj.tool_call);
  const events: AgentEvent[] = [];
  if (subtype === "started" || subtype === "start") {
    events.push({
      type: "tool.started",
      toolCallId: callId,
      name,
      args: toolArgs(body),
    });
    return { events, log: { kind: "tool", summary: "正在执行", raw } };
  }
  if (subtype === "completed" || subtype === "complete" || subtype === "finished") {
    const output = toolOutput(body);
    if (output) events.push({ type: "tool.output", toolCallId: callId, chunk: output });
    events.push({ type: "tool.finished", toolCallId: callId, result: body ?? null });
    for (const filePath of unique(collectPaths(body))) {
      events.push({ type: "file.changed", path: filePath, op: opFor(name) });
    }
    return { events, log: { kind: "tool", summary: "已完成", raw } };
  }
  return { events, log: { kind: "tool", summary: "工具", raw } };
}

function assistantText(obj: Record<string, unknown>): string {
  if (typeof obj.text === "string") return obj.text;
  const message = obj.message;
  if (!message || typeof message !== "object") return "";
  const content = (message as Record<string, unknown>).content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (!part || typeof part !== "object") return "";
      const record = part as Record<string, unknown>;
      if (record.type === "text" && typeof record.text === "string") return record.text;
      return "";
    })
    .join("");
}

function hasModelCall(obj: Record<string, unknown>): boolean {
  const id = obj.model_call_id;
  return typeof id === "string" ? id.length > 0 : id != null;
}

function toolIdentity(toolCall: unknown): { name: string; body: unknown } {
  if (!toolCall || typeof toolCall !== "object" || Array.isArray(toolCall)) {
    return { name: "工具", body: toolCall };
  }
  const entries = Object.entries(toolCall as Record<string, unknown>);
  if (entries.length === 0) return { name: "工具", body: toolCall };
  const [key, body] = entries[0];
  const name = key.replace(/ToolCall$/i, "") || key;
  return { name, body };
}

function toolArgs(body: unknown): unknown {
  if (!body || typeof body !== "object") return {};
  const args = (body as Record<string, unknown>).args;
  return args ?? {};
}

function toolOutput(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const record = body as Record<string, unknown>;
  for (const key of ["output", "stdout", "text"]) {
    if (typeof record[key] === "string") return record[key];
  }
  const result = record.result;
  if (typeof result === "string") return result;
  return "";
}

function collectPaths(value: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 6 || !value || typeof value !== "object") return out;
  if (Array.isArray(value)) {
    for (const item of value) collectPaths(item, out, depth + 1);
    return out;
  }
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (PATH_KEYS.has(key) && typeof inner === "string" && inner.trim()) {
      out.push(inner.trim());
    } else if (inner && typeof inner === "object") {
      collectPaths(inner, out, depth + 1);
    }
  }
  return out;
}

function opFor(name: string): FileOp {
  const normalized = name.toLowerCase();
  if (normalized.includes("delete") || normalized.includes("remove")) return "delete";
  if (normalized.includes("write") || normalized.includes("create") || normalized.includes("add")) {
    return "create";
  }
  return "modify";
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function stringField(obj: Record<string, unknown>, key: string): string {
  const value = obj[key];
  return typeof value === "string" ? value : "";
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 80 ? `${flat.slice(0, 80)}…` : flat || "助手";
}
