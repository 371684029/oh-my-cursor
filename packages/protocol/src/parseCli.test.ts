import { describe, expect, it } from "vitest";
import { interpretCliLine } from "./parseCli.js";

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
});
