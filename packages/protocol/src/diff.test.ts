import { describe, expect, it } from "vitest";
import type { Block } from "./types.js";
import { diffTexts, fileChangeFromTool, parseGitDiff, parseUnifiedDiff, sessionDiffFiles } from "./diff.js";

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

  it("parses git diff output into file entries", () => {
    const sample = `diff --git a/src/a.ts b/src/a.ts
index 111..222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,2 +1,2 @@
-旧行
+新行
 上下文
`;
    const files = parseGitDiff(sample);
    expect(files).toHaveLength(1);
    expect(files[0]?.path).toBe("src/a.ts");
    expect(files[0]?.lines.map((line) => line.kind)).toEqual(["del", "add", "ctx"]);
  });

  it("lists each session file.changed event in order", () => {
    const blocks: Block[] = [
      {
        kind: "event",
        event: {
          type: "file.changed",
          path: "x.txt",
          op: "create",
          lines: [{ kind: "add", text: "a" }],
        },
      },
      {
        kind: "event",
        event: { type: "file.changed", path: "x.txt", op: "modify", lines: [{ kind: "add", text: "c" }] },
      },
    ];
    expect(sessionDiffFiles(blocks).map((file) => file.op)).toEqual(["create", "modify"]);
  });
});
