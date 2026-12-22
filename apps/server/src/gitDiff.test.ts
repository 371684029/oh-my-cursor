import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { branchDiffFiles, workspaceUnavailableDiff } from "./gitDiff.js";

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
    expect(diff.status).toBe("not_git");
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
    expect(diff.status).toBe("error");
    expect(diff.error).toBeTruthy();
    expect(diff.baseLabel).toBe("无法读取 Git 差异");
    expect(diff.files).toEqual([]);
  });

  it("returns ok status for a clean git repository", async () => {
    const dir = tempDir();
    execFileSync("git", ["init", "-b", "main"], { cwd: dir });
    const diff = await branchDiffFiles(dir);
    expect(diff.status).toBe("ok");
    expect(diff.error).toBeUndefined();
    expect(diff.files).toEqual([]);
  });

  it("distinguishes unconfigured and invalid workspace states", () => {
    const unconfigured = workspaceUnavailableDiff("unconfigured");
    expect(unconfigured.status).toBe("unconfigured");
    expect(unconfigured.baseLabel).toBe("未选择工作区");
    expect(unconfigured.files).toEqual([]);

    const invalid = workspaceUnavailableDiff("invalid", "/missing/repo");
    expect(invalid.status).toBe("invalid");
    expect(invalid.baseLabel).toBe("仓库路径无效");
    expect(invalid.error).toContain("/missing/repo");
    expect(invalid.files).toEqual([]);
  });
});
