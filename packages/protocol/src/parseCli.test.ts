import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { interpretCliLine } from "./parseCli.js";

const fixturePath = fileURLToPath(new URL("../fixtures/stream-json-sample.jsonl", import.meta.url));

function line(value: unknown): string {
  return JSON.stringify(value);
}

describe("interpretCliLine", () => {
  it("keeps streaming assistant deltas and drops duplicate flushes", () => {
    const kept = interpretCliLine(
      line({
        type: "assistant",
        timestamp_ms: 1,
        message: { content: [{ type: "text", text: "你" }] },
      }),
    );
    const beforeTool = interpretCliLine(
      line({
        type: "assistant",
        timestamp_ms: 2,
        model_call_id: "call-1",
        message: { content: [{ type: "text", text: "你" }] },
      }),
    );
    const finalFlush = interpretCliLine(
      line({
        type: "assistant",
        message: { content: [{ type: "text", text: "你好" }] },
      }),
    );
    expect(kept?.effects).toEqual([{ type: "delta", text: "你" }]);
    expect(beforeTool?.effects).toEqual([]);
    expect(beforeTool?.summary).toBe("重复输出");
    expect(finalFlush?.effects).toEqual([]);
  });

  it("reads init, tool calls, file changes, and the terminal result", () => {
    const init = interpretCliLine(
      line({ type: "system", subtype: "init", session_id: "cli-1", model: "composer" }),
    );
    const started = interpretCliLine(
      line({
        type: "tool_call",
        subtype: "started",
        call_id: "c1",
        tool_call: { writeToolCall: { args: { path: "notes.txt" } } },
      }),
    );
    const finished = interpretCliLine(
      line({
        type: "tool_call",
        subtype: "completed",
        call_id: "c1",
        tool_call: {
          writeToolCall: {
            args: { path: "notes.txt" },
            result: { success: { path: "/repo/notes.txt", linesCreated: 1 } },
          },
        },
      }),
    );
    const result = interpretCliLine(
      line({
        type: "result",
        subtype: "success",
        usage: { inputTokens: 4, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      }),
    );
    expect(init?.effects[0]).toMatchObject({ type: "init", cliSessionId: "cli-1", model: "composer" });
    expect(started?.effects[0]).toMatchObject({ type: "tool-started", name: "写入文件", toolCallId: "c1" });
    expect(finished?.effects[0]).toMatchObject({
      type: "tool-finished",
      ok: true,
      file: { path: "/repo/notes.txt", op: "modify" },
    });
    expect(result?.effects[0]).toMatchObject({
      type: "turn-finished",
      ok: true,
      usage: { inputTokens: 4, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
    });
  });

  it("reports lines that are not JSON", () => {
    expect(interpretCliLine("not-json")).toMatchObject({ logKind: "error", summary: "无法解析输出" });
    expect(interpretCliLine("   ")).toBeNull();
  });

  it("parses the committed stream-json fixture", () => {
    const lines = fs
      .readFileSync(fixturePath, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const effects = lines.flatMap((line) => interpretCliLine(line)?.effects ?? []);
    expect(effects).toContainEqual({ type: "init", cliSessionId: "cli-fixture-sample", model: "composer-2.5" });
    expect(effects.filter((effect) => effect.type === "delta").map((effect) => effect.text)).toEqual([
      "开始",
      "处理中",
    ]);
    expect(effects.find((effect) => effect.type === "tool-started" && effect.toolCallId === "read-1")).toMatchObject({
      name: "读取文件",
      args: { path: "README.md" },
    });
    expect(effects.find((effect) => effect.type === "tool-finished" && effect.toolCallId === "write-1")).toMatchObject({
      name: "写入文件",
      ok: true,
      file: { path: "notes.txt", op: "create" },
    });
    expect(effects.find((effect) => effect.type === "turn-finished")).toMatchObject({
      ok: true,
      usage: { inputTokens: 88, outputTokens: 12, cacheReadTokens: 0, cacheWriteTokens: 0 },
    });
  });
});
