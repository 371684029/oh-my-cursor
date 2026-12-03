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
        event: { type: "tool.finished", toolCallId: "c1", result: { ok: true, detail: null } },
      },
      { kind: "event", event: { type: "file.changed", path: "README.md", op: "modify" } },
      { kind: "event", event: { type: "session.error", message: "运行失败" } },
    ];
    const view = blocksToView(blocks);
    expect(view.map((item) => item.role)).toEqual(["user", "assistant", "error"]);
    expect(view[1]?.text).toBe("你好");
    expect(view[1]?.tools[0]).toMatchObject({ name: "读取文件", status: "done" });
    expect(view[1]?.files).toEqual([{ path: "README.md", op: "modify" }]);
    expect(view[2]?.text).toBe("运行失败");
  });
});
