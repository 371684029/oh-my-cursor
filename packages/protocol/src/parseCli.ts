import type { LogKind } from "./types.js";

export type CliEffect =
  | { type: "init"; cliSessionId?: string; model?: string }
  | { type: "delta"; text: string }
  | { type: "tool-started"; toolCallId: string; name: string; args: unknown }
  | {
      type: "tool-finished";
      toolCallId: string;
      name: string;
      ok: boolean;
      result: unknown;
      file?: { path: string; op: "create" | "modify" | "delete" };
    }
  | { type: "turn-finished"; ok: boolean };

export interface CliLine {
  raw: unknown;
  logKind: LogKind;
  summary: string;
  effects: CliEffect[];
}

const TOOL_LABELS: Record<string, string> = {
  readToolCall: "读取文件",
  writeToolCall: "写入文件",
  editToolCall: "编辑文件",
  deleteToolCall: "删除文件",
  shellToolCall: "执行命令",
  grepToolCall: "搜索",
  lsToolCall: "列出目录",
  globToolCall: "查找文件",
};

function clip(text: string, fallback: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  if (!one) return fallback;
  return one.length > 80 ? `${one.slice(0, 80)}…` : one;
}

function textOf(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const content = (message as { content?: unknown }).content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => {
      if (!part || typeof part !== "object") return "";
      const text = (part as { text?: unknown }).text;
      return typeof text === "string" ? text : "";
    })
    .join("");
}

function describeTool(toolCall: unknown): {
  name: string;
  args: unknown;
  ok?: boolean;
  result: unknown;
  file?: { path: string; op: "create" | "modify" | "delete" };
} {
  if (!toolCall || typeof toolCall !== "object") {
    return { name: "工具", args: {}, result: toolCall };
  }
  const record = toolCall as Record<string, unknown>;
  const fn = record.function;
  if (fn && typeof fn === "object") {
    const body = fn as { name?: unknown; arguments?: unknown; args?: unknown; result?: unknown };
    return {
      name: typeof body.name === "string" && body.name ? body.name : "工具",
      args: body.arguments ?? body.args ?? {},
      result: body.result,
    };
  }
  const key = Object.keys(record)[0] ?? "工具";
  const body = (record[key] ?? {}) as {
    args?: unknown;
    result?: unknown;
  };
  const args = body.args ?? {};
  const result = body.result;
  let ok: boolean | undefined;
  if (result && typeof result === "object") {
    if ("success" in result) ok = true;
    else if ("error" in result || "failure" in result) ok = false;
  }
  const pathValue =
    result && typeof result === "object" && "success" in result
      ? (result as { success?: { path?: unknown } }).success?.path
      : undefined;
  const argPath =
    args && typeof args === "object" && "path" in args ? (args as { path?: unknown }).path : undefined;
  const filePath = typeof pathValue === "string" ? pathValue : typeof argPath === "string" ? argPath : "";
  let file: { path: string; op: "create" | "modify" | "delete" } | undefined;
  if (filePath) {
    if (key === "deleteToolCall") file = { path: filePath, op: "delete" };
    else if (key === "writeToolCall" || key === "editToolCall") file = { path: filePath, op: "modify" };
  }
  return {
    name: TOOL_LABELS[key] ?? key,
    args,
    ok,
    result,
    file,
  };
}

export function interpretCliLine(line: string): CliLine | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed) as unknown;
  } catch {
    return { raw: trimmed, logKind: "error", summary: "无法解析输出", effects: [] };
  }
  if (!raw || typeof raw !== "object") {
    return { raw, logKind: "system", summary: "输出", effects: [] };
  }
  const event = raw as Record<string, unknown>;
  if (event.type === "system" && event.subtype === "init") {
    return {
      raw,
      logKind: "system",
      summary: "已启动",
      effects: [
        {
          type: "init",
          cliSessionId: typeof event.session_id === "string" ? event.session_id : undefined,
          model: typeof event.model === "string" ? event.model : undefined,
        },
      ],
    };
  }
  if (event.type === "assistant") {
    const hasTimestamp = Object.prototype.hasOwnProperty.call(event, "timestamp_ms");
    const hasModelCall = Object.prototype.hasOwnProperty.call(event, "model_call_id");
    const text = textOf(event.message);
    if (hasTimestamp && !hasModelCall) {
      return {
        raw,
        logKind: "assistant",
        summary: clip(text, "助手"),
        effects: [{ type: "delta", text }],
      };
    }
    return { raw, logKind: "assistant", summary: "重复输出", effects: [] };
  }
  if (event.type === "tool_call") {
    const info = describeTool(event.tool_call);
    const toolCallId = typeof event.call_id === "string" ? event.call_id : "";
    if (event.subtype === "started") {
      return {
        raw,
        logKind: "tool",
        summary: `正在执行 ${info.name}`,
        effects: [{ type: "tool-started", toolCallId, name: info.name, args: info.args }],
      };
    }
    if (event.subtype === "completed") {
      const ok = info.ok !== false;
      return {
        raw,
        logKind: "tool",
        summary: `${ok ? "已完成" : "失败"} ${info.name}`,
        effects: [
          {
            type: "tool-finished",
            toolCallId,
            name: info.name,
            ok,
            result: { ok, detail: info.result ?? null },
            file: ok ? info.file : undefined,
          },
        ],
      };
    }
  }
  if (event.type === "result") {
    const ok = event.subtype === "success" && event.is_error !== true;
    return {
      raw,
      logKind: "result",
      summary: ok ? "本轮结束" : "运行失败",
      effects: [{ type: "turn-finished", ok }],
    };
  }
  if (event.type === "user") {
    return { raw, logKind: "system", summary: "用户", effects: [] };
  }
  return {
    raw,
    logKind: "system",
    summary: typeof event.type === "string" ? event.type : "输出",
    effects: [],
  };
}
