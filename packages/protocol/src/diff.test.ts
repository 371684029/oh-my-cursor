import { describe, expect, it } from "vitest";
import type { Block } from "./types.js";
import {
  diffTexts,
  diffTextsWithMeta,
  fileChangeFromTool,
  formatDiffReference,
  parseGitDiff,
  parseUnifiedDiff,
  sessionDiffFiles,
} from "./diff.js";

describe("file diffs", () => {
  it("colors a unified diff as adds, deletes, and context with line numbers", () => {
    expect(parseUnifiedDiff("@@ -10,2 +20,2 @@\n-第一行\n+改过的第一行\n 第二行\n")).toEqual([
      { kind: "del", text: "第一行", oldLine: 10 },
      { kind: "add", text: "改过的第一行", newLine: 20 },
      { kind: "ctx", text: "第二行", oldLine: 11, newLine: 21 },
    ]);
  });

  it("diffs old and new text with 1-based line numbers when the tool has no patch", () => {
    expect(diffTexts("旧\n留", "新\n留")).toEqual([
      { kind: "del", text: "旧", oldLine: 1 },
      { kind: "add", text: "新", newLine: 1 },
      { kind: "ctx", text: "留", oldLine: 2, newLine: 2 },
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
    const renamed = fileChangeFromTool("StrReplace", { path: "notes.txt", old_string: "第一行", new_string: "改过的第一行" }, {});
    expect(renamed?.op).toBe("modify");
    expect(fileChangeFromTool("shell", { path: "notes.txt", old_string: "a", new_string: "b" }, {})).toBeUndefined();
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

  it("formats whole-file and selected-line diff references for chat rework", () => {
    const file = {
      path: "src/app.ts",
      op: "modify" as const,
      added: 1,
      removed: 1,
      lines: [
        { kind: "ctx" as const, text: "const a = 1;" },
        { kind: "del" as const, text: "const b = 2;" },
        { kind: "add" as const, text: "const b = 3;" },
      ],
    };
    const full = formatDiffReference(file);
    expect(full).toContain("@src/app.ts");
    expect(full).toContain("```diff\n const a = 1;\n-const b = 2;\n+const b = 3;\n```");

    const partial = formatDiffReference(file, [2, 1, 99, 2]);
    expect(partial).toContain("共 2 行");
    expect(partial).toContain("-const b = 2;\n+const b = 3;");
    expect(partial).not.toContain("const a = 1;");
  });

  it("reports truncation when text diffs exceed 400 lines", () => {
    const small = diffTextsWithMeta("a\nb", "a\nc");
    expect(small.truncated).toBe(false);

    const bigBefore = Array.from({ length: 420 }, (_, i) => `old-${i}`).join("\n");
    const bigAfter = Array.from({ length: 420 }, (_, i) => `new-${i}`).join("\n");
    const big = diffTextsWithMeta(bigBefore, bigAfter);
    expect(big.truncated).toBe(true);

    const fromTool = fileChangeFromTool(
      "editToolCall",
      { path: "big.txt", old_string: bigBefore, new_string: bigAfter },
      { success: { path: "big.txt" } },
    );
    expect(fromTool?.truncated).toBe(true);
  });
});
