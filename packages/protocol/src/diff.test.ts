import { describe, expect, it } from "vitest";
import { diffTexts, fileChangeFromTool, parseUnifiedDiff } from "./diff.js";

describe("file diffs", () => {
  it("colors a unified diff as adds, deletes, and context", () => {
    expect(parseUnifiedDiff("@@ -1,2 +1,2 @@\n-第一行\n+改过的第一行\n 第二行\n")).toEqual([
      { kind: "del", text: "第一行" },
      { kind: "add", text: "改过的第一行" },
      { kind: "ctx", text: "第二行" },
    ]);
  });

  it("diffs old and new text when the tool has no patch", () => {
    expect(diffTexts("旧\n留", "新\n留")).toEqual([
      { kind: "del", text: "旧" },
      { kind: "add", text: "新" },
      { kind: "ctx", text: "留" },
    ]);
  });

  it("treats a write of only new lines as a create and an edit as a modify", () => {
    const created = fileChangeFromTool(
      "writeToolCall",
      { path: "notes.txt" },
      { success: { path: "notes.txt", diffString: "@@ -0,0 +1,2 @@\n+第一行\n+第二行\n" } },
    );
    expect(created).toMatchObject({ op: "create", added: 2, removed: 0 });
    const edited = fileChangeFromTool(
      "editToolCall",
      { path: "notes.txt", old_string: "第一行", new_string: "改过的第一行" },
      { success: { path: "notes.txt" } },
    );
    expect(edited?.op).toBe("modify");
    expect(edited?.lines.map((line) => line.kind)).toEqual(["del", "add"]);
    const removed = fileChangeFromTool(
      "deleteToolCall",
      { path: "old.txt" },
      { success: { path: "old.txt", diffString: "@@ -1 +0,0 @@\n-过期内容\n" } },
    );
    expect(removed).toMatchObject({ op: "delete", added: 0, removed: 1 });
  });
});
