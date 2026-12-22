import { describe, expect, it } from "vitest";
import { filesFromToolUpdate, noteToolCall, type ToolTrack } from "./acpFiles.js";

describe("ACP file changes", () => {
  it("uses the protocol diff content when the tool name is not a Cursor tool", () => {
    const files = filesFromToolUpdate({
      name: "apply_patch",
      kind: "edit",
      content: [{ type: "diff", path: "src/app.ts", oldText: "旧", newText: "新" }],
      locations: [{ path: "src/other.ts" }],
    });
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ path: "src/app.ts", op: "modify", added: 1, removed: 1 });
  });

  it("lists a path without line text when an edit only reports locations", () => {
    const files = filesFromToolUpdate({
      name: "customEdit",
      kind: "edit",
      locations: [{ path: "README.md" }, { path: "README.md" }, { path: "docs/a.md" }],
    });
    expect(files).toEqual([
      { path: "README.md", op: "modify", added: 0, removed: 0, lines: [] },
      { path: "docs/a.md", op: "modify", added: 0, removed: 0, lines: [] },
    ]);
    expect(filesFromToolUpdate({ name: "read", kind: "read", locations: [{ path: "README.md" }] })).toEqual([]);
  });

  it("emits one file change when both the call and the update say completed", () => {
    const tools = new Map<string, ToolTrack>();
    const first = noteToolCall(tools, {
      toolCallId: "call-1",
      name: "edit",
      title: "编辑 README",
      kind: "edit",
      status: "completed",
      locations: [{ path: "README.md" }],
      content: [{ type: "diff", path: "README.md", oldText: "a", newText: "b" }],
    });
    const second = noteToolCall(tools, {
      toolCallId: "call-1",
      status: "completed",
      locations: [{ path: "README.md" }],
    });
    expect(first.started?.title).toBe("编辑 README");
    expect(first.finished?.files).toHaveLength(1);
    expect(first.finished?.files[0]?.path).toBe("README.md");
    expect(second.started).toBeUndefined();
    expect(second.finished).toBeUndefined();
  });

  it("keeps the diff from the first update when completion arrives later", () => {
    const tools = new Map<string, ToolTrack>();
    noteToolCall(tools, {
      toolCallId: "call-2",
      name: "write",
      status: "in_progress",
      content: [{ type: "diff", path: "new.txt", newText: "hello" }],
    });
    const done = noteToolCall(tools, { toolCallId: "call-2", status: "completed" });
    expect(done.started).toBeUndefined();
    expect(done.finished?.files[0]).toMatchObject({ path: "new.txt", op: "create", added: 1 });
  });

  it("marks oversized content diffs as truncated", () => {
    const big = Array.from({ length: 420 }, (_, i) => `line-${i}`).join("\n");
    const files = filesFromToolUpdate({
      name: "apply_patch",
      kind: "edit",
      content: [{ type: "diff", path: "large.txt", oldText: "", newText: big }],
    });
    expect(files).toHaveLength(1);
    expect(files[0]?.truncated).toBe(true);
  });
});
