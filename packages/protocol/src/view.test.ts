import { describe, expect, it } from "vitest";
import type { Block } from "./types.js";
import { blocksToView } from "./view.js";

describe("blocksToView", () => {
  it("joins deltas, tool cards, and file notes onto one assistant reply", () => {
    const blocks: Block[] = [
      { kind: "user", text: "看一下" },
      { kind: "event", event: { type: "assistant.delta", text: "你" } },
      { kind: "event", event: { type: "assistant.delta", text: "好" } },
      {
        kind: "event",
        event: { type: "tool.started", toolCallId: "c1", name: "读取文件", args: { path: "README.md" } },
      },
      {
        kind: "event",
        event: { type: "tool.finished", toolCallId: "c1", result: { ok: true, detail: "第一行" } },
      },
      { kind: "event", event: { type: "file.changed", path: "README.md", op: "modify" } },
      { kind: "event", event: { type: "session.error", message: "运行失败" } },
    ];
    const view = blocksToView(blocks);
    expect(view.map((item) => item.role)).toEqual(["user", "assistant", "error"]);
    expect(view[1]?.text).toBe("你好");
    expect(view[1]?.tools[0]).toMatchObject({ name: "读取文件", status: "done", output: "第一行" });
    expect(view[1]?.files).toEqual([{ path: "README.md", op: "modify", added: 0, removed: 0, lines: [] }]);
    expect(view[2]?.text).toBe("运行失败");
  });

  it("finishes the latest tool card when a later turn reuses the call id", () => {
    const blocks: Block[] = [
      { kind: "user", text: "第一句" },
      { kind: "event", event: { type: "assistant.delta", text: "先看" } },
      {
        kind: "event",
        event: { type: "tool.started", toolCallId: "read-1", name: "读取文件", args: { path: "README.md" } },
      },
      {
        kind: "event",
        event: { type: "tool.finished", toolCallId: "read-1", result: { ok: true } },
      },
      { kind: "user", text: "第二句" },
      { kind: "event", event: { type: "assistant.delta", text: "再看" } },
      {
        kind: "event",
        event: { type: "tool.started", toolCallId: "read-1", name: "读取文件", args: { path: "README.md" } },
      },
      {
        kind: "event",
        event: { type: "tool.finished", toolCallId: "read-1", result: { ok: true } },
      },
    ];
    const view = blocksToView(blocks);
    const assistants = view.filter((item) => item.role === "assistant");
    expect(assistants.map((item) => item.tools[0]?.status)).toEqual(["done", "done"]);
  });

  it("attaches planId from plan.created event onto the assistant item", () => {
    const blocks: Block[] = [
      { kind: "user", text: "给我计划", mode: "plan" },
      { kind: "event", event: { type: "assistant.delta", text: "1. 先检查" } },
      { kind: "event", event: { type: "plan.created", planId: "plan-abc-123" } },
    ];
    const view = blocksToView(blocks);
    expect(view[1]?.planId).toBe("plan-abc-123");
  });
});
