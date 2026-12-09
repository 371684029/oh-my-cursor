import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { branchDiffFiles } from "./gitDiff.js";

const dirs: string[] = [];

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omc-git-"));
  dirs.push(dir);
  return dir;
}

describe("branchDiffFiles", () => {
  it("reports a non-repository instead of a clean tree", async () => {
    const diff = await branchDiffFiles(tempDir());
    expect(diff.error).toBe("当前目录不是 Git 仓库");
    expect(diff.files).toEqual([]);
    expect(diff.baseLabel).not.toContain("干净");
  });

  it("reports a git failure instead of an empty diff", async () => {
    const dir = tempDir();
    execFileSync("git", ["init", "-b", "main"], { cwd: dir });
    fs.writeFileSync(path.join(dir, "a.txt"), "hello\n");
    execFileSync("git", ["add", "a.txt"], { cwd: dir });
    fs.writeFileSync(path.join(dir, ".git", "index"), "not-an-index");
    const diff = await branchDiffFiles(dir);
    expect(diff.error).toBeTruthy();
    expect(diff.baseLabel).toBe("无法读取 Git 差异");
    expect(diff.files).toEqual([]);
  });
});
