import { execFileSync } from "node:child_process";
import { parseGitDiff, type FileDiff } from "@oh-my-cursor/protocol";

function runGit(cwd: string, args: string[]): string {
  try {
    return execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      maxBuffer: 12 * 1024 * 1024,
    });
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    if (typeof stdout === "string") return stdout;
    return "";
  }
}

function refExists(cwd: string, ref: string): boolean {
  try {
    execFileSync("git", ["-C", cwd, "rev-parse", "--verify", ref], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function pickBaseRef(cwd: string): string {
  if (refExists(cwd, "main")) return "main";
  if (refExists(cwd, "master")) return "master";
  return "HEAD";
}

export function branchDiffFiles(workspace: string): { baseLabel: string; files: FileDiff[] } {
  const cwd = workspace;
  const base = pickBaseRef(cwd);
  if (base === "HEAD") {
    const patch = runGit(cwd, ["diff", "HEAD", "--no-color"]);
    return { baseLabel: "相对 HEAD（未提交改动）", files: parseGitDiff(patch) };
  }
  const patch = runGit(cwd, ["diff", `${base}...HEAD`, "--no-color"]);
  const files = parseGitDiff(patch);
  if (files.length > 0) {
    return { baseLabel: `相对 ${base} 分支`, files };
  }
  const local = runGit(cwd, ["diff", "HEAD", "--no-color"]);
  return { baseLabel: "相对 HEAD（未提交改动）", files: parseGitDiff(local) };
}