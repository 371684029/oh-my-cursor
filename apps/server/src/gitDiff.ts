import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import {
  DIFF_STORE_LINES,
  parseGitDiff,
  type DiffBranchResponse,
  type DiffCommitResponse,
  type DiffLine,
  type FileDiff,
} from "@oh-my-cursor/protocol";

const execFileAsync = promisify(execFile);
const MAX_UNTRACKED_FILES = 100;
const MAX_UNTRACKED_BYTES = 512 * 1024;
const GIT_TIMEOUT_MS = 60_000;

export class GitActionError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface GitOutput {
  ok: boolean;
  stdout: string;
  message: string;
}

function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Buffer.isBuffer(value)) return value.toString("utf8");
  return "";
}

async function runGit(cwd: string, args: string[]): Promise<GitOutput> {
  try {
    const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      maxBuffer: 12 * 1024 * 1024,
      timeout: GIT_TIMEOUT_MS,
    });
    return { ok: true, stdout: stdout ?? "", message: "" };
  } catch (error) {
    const err = error as { stdout?: unknown; stderr?: unknown; code?: unknown };
    const stderr = asText(err.stderr).trim();
    const detail =
      stderr.split(/\r?\n/)[0] || (err.code === "ENOENT" ? "找不到 git" : "Git 命令失败");
    return { ok: false, stdout: asText(err.stdout), message: detail };
  }
}

async function runGitStrict(cwd: string, args: string[], fallbackMessage: string): Promise<string> {
  const result = await runGit(cwd, args);
  if (!result.ok) {
    throw new GitActionError(400, result.message ? `${fallbackMessage}：${result.message}` : fallbackMessage);
  }
  return result.stdout;
}

async function refExists(cwd: string, ref: string): Promise<boolean> {
  const result = await runGit(cwd, ["rev-parse", "--verify", ref]);
  return result.ok;
}

async function isGitRepo(cwd: string): Promise<boolean> {
  const result = await runGit(cwd, ["rev-parse", "--is-inside-work-tree"]);
  return result.ok && result.stdout.trim() === "true";
}

export function workspaceUnavailableDiff(kind: "unconfigured" | "invalid", rawPath?: string): DiffBranchResponse {
  if (kind === "unconfigured") {
    return {
      status: "unconfigured",
      baseLabel: "未选择工作区",
      files: [],
      staged: [],
      unstaged: [],
      hasStaged: false,
      error: "尚未配置仓库路径，请先在设置中选择工作区目录",
    };
  }
  return {
    status: "invalid",
    baseLabel: "仓库路径无效",
    files: [],
    staged: [],
    unstaged: [],
    hasStaged: false,
    error: rawPath ? `仓库路径不存在或无法访问：${rawPath}` : "仓库路径不存在或无法访问",
  };
}

function failedDiff(message: string): DiffBranchResponse {
  return {
    status: "error",
    baseLabel: "无法读取 Git 差异",
    files: [],
    staged: [],
    unstaged: [],
    hasStaged: false,
    error: message,
  };
}

function pickBaseRef(exists: { main: boolean; master: boolean }): string {
  if (exists.main) return "main";
  if (exists.master) return "master";
  return "HEAD";
}

export function normalizeGitRelPath(workspace: string, rawPath: string): string {
  const cleaned = rawPath.trim();
  if (!cleaned || cleaned.includes("\0") || /[\r\n]/.test(cleaned)) {
    throw new GitActionError(400, "文件路径无效");
  }
  if (cleaned.startsWith("-")) {
    throw new GitActionError(400, "文件路径无效");
  }
  const posixPath = cleaned.replace(/\\/g, "/");
  if (posixPath.startsWith("/") || /^[a-zA-Z]:/.test(posixPath)) {
    throw new GitActionError(400, "文件路径必须位于当前仓库内");
  }
  const segments = posixPath.split("/").filter((part) => part.length > 0);
  if (segments.length === 0 || segments.some((part) => part === "." || part === ".." || part === ".git")) {
    throw new GitActionError(400, "文件路径无效");
  }
  const normalized = segments.join("/");
  let realRoot: string;
  try {
    realRoot = fs.realpathSync(workspace);
  } catch {
    throw new GitActionError(400, "仓库路径无效");
  }
  const resolved = path.resolve(realRoot, normalized);
  if (!resolved.startsWith(`${realRoot}${path.sep}`)) {
    throw new GitActionError(400, "文件路径超出当前仓库范围");
  }
  return normalized;
}

async function listUntrackedFiles(cwd: string): Promise<FileDiff[]> {
  const listed = await runGit(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (!listed.ok) throw new GitActionError(400, listed.message || "无法列出未跟踪文件");
  if (!listed.stdout) return [];
  const relPaths = listed.stdout.split("\0").filter(Boolean).slice(0, MAX_UNTRACKED_FILES);
  const files: FileDiff[] = [];
  let realRoot = cwd;
  try {
    realRoot = await fs.promises.realpath(cwd);
  } catch {
    return [];
  }

  for (const rel of relPaths) {
    const abs = path.resolve(realRoot, rel);
    if (!abs.startsWith(`${realRoot}${path.sep}`)) continue;
    let stat: fs.Stats;
    try {
      stat = await fs.promises.lstat(abs);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    if (stat.size > MAX_UNTRACKED_BYTES) {
      files.push({
        path: rel,
        op: "create",
        added: 0,
        removed: 0,
        lines: [],
        truncated: true,
        section: "unstaged",
        untracked: true,
      });
      continue;
    }
    let buffer: Buffer;
    try {
      buffer = await fs.promises.readFile(abs);
    } catch {
      continue;
    }
    if (buffer.includes(0)) {
      files.push({
        path: rel,
        op: "create",
        added: 0,
        removed: 0,
        lines: [],
        section: "unstaged",
        untracked: true,
      });
      continue;
    }
    const text = buffer.toString("utf8");
    const rawLines = text === "" ? [] : text.replace(/\r\n/g, "\n").split("\n");
    if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") rawLines.pop();
    const truncated = rawLines.length > DIFF_STORE_LINES;
    const lines: DiffLine[] = rawLines.slice(0, DIFF_STORE_LINES).map((line) => ({ kind: "add", text: line }));
    files.push({
      path: rel,
      op: "create",
      added: rawLines.length,
      removed: 0,
      lines,
      truncated: truncated || undefined,
      section: "unstaged",
      untracked: true,
    });
  }
  return files;
}

export async function branchDiffFiles(workspace: string): Promise<DiffBranchResponse> {
  const cwd = workspace;
  if (!(await isGitRepo(cwd))) {
    return {
      status: "not_git",
      baseLabel: "当前目录不是 Git 仓库",
      files: [],
      staged: [],
      unstaged: [],
      hasStaged: false,
      error: "当前目录不是 Git 仓库",
    };
  }

  try {
    const stagedRun = await runGit(cwd, ["diff", "--cached", "--no-color"]);
    if (!stagedRun.ok) return failedDiff(stagedRun.message);
    const unstagedRun = await runGit(cwd, ["diff", "--no-color"]);
    if (!unstagedRun.ok) return failedDiff(unstagedRun.message);
    const staged = parseGitDiff(stagedRun.stdout).map((file) => ({
      ...file,
      section: "staged" as const,
    }));
    const trackedUnstaged = parseGitDiff(unstagedRun.stdout).map((file) => ({
      ...file,
      section: "unstaged" as const,
    }));
    const untracked = await listUntrackedFiles(cwd);
    const unstaged = [...trackedUnstaged, ...untracked];

    if (staged.length > 0 || unstaged.length > 0) {
      return {
        status: "ok",
        baseLabel: "工作区未提交改动",
        files: [...staged, ...unstaged],
        staged,
        unstaged,
        hasStaged: staged.length > 0,
      };
    }

    const base = pickBaseRef({
      main: await refExists(cwd, "main"),
      master: await refExists(cwd, "master"),
    });
    if (base !== "HEAD") {
      const branchRun = await runGit(cwd, ["diff", `${base}...HEAD`, "--no-color"]);
      if (!branchRun.ok) return failedDiff(branchRun.message);
      const branchFiles = parseGitDiff(branchRun.stdout);
      if (branchFiles.length > 0) {
        return {
          status: "ok",
          baseLabel: `相对 ${base} 分支`,
          files: branchFiles,
          staged: [],
          unstaged: [],
          hasStaged: false,
        };
      }
    }

    return {
      status: "ok",
      baseLabel: "相对 HEAD（工作区干净）",
      files: [],
      staged: [],
      unstaged: [],
      hasStaged: false,
    };
  } catch (error) {
    if (error instanceof GitActionError) return failedDiff(error.message);
    throw error;
  }
}

export async function stageFiles(workspace: string, options: { paths?: string[]; all?: boolean }): Promise<void> {
  if (!(await isGitRepo(workspace))) throw new GitActionError(400, "当前目录不是 Git 仓库");
  if (options.all) {
    await runGitStrict(workspace, ["add", "-A"], "暂存全部改动失败");
    return;
  }
  const normalized = (options.paths ?? []).map((item) => normalizeGitRelPath(workspace, item));
  if (normalized.length === 0) throw new GitActionError(400, "请选择要暂存的文件");
  await runGitStrict(workspace, ["add", "--", ...normalized], "暂存文件失败");
}

export async function unstageFiles(workspace: string, options: { paths?: string[]; all?: boolean }): Promise<void> {
  if (!(await isGitRepo(workspace))) throw new GitActionError(400, "当前目录不是 Git 仓库");
  const hasHead = await refExists(workspace, "HEAD");
  if (options.all) {
    if (hasHead) {
      await runGitStrict(workspace, ["reset", "HEAD"], "取消暂存失败");
    } else {
      await runGitStrict(workspace, ["rm", "--cached", "-r", "--ignore-unmatch", "."], "取消暂存失败");
    }
    return;
  }
  const normalized = (options.paths ?? []).map((item) => normalizeGitRelPath(workspace, item));
  if (normalized.length === 0) throw new GitActionError(400, "请选择要取消暂存的文件");
  if (hasHead) {
    await runGitStrict(workspace, ["reset", "HEAD", "--", ...normalized], "取消暂存失败");
  } else {
    await runGitStrict(workspace, ["rm", "--cached", "-r", "--ignore-unmatch", "--", ...normalized], "取消暂存失败");
  }
}

async function isTrackedByGit(cwd: string, relPath: string): Promise<boolean> {
  const result = await runGit(cwd, ["ls-files", "--error-unmatch", "--", relPath]);
  return result.ok;
}

export async function discardFile(workspace: string, relPath: string, untrackedHint = false): Promise<void> {
  if (!(await isGitRepo(workspace))) throw new GitActionError(400, "当前目录不是 Git 仓库");
  const normalized = normalizeGitRelPath(workspace, relPath);
  const tracked = await isTrackedByGit(workspace, normalized);
  if (!tracked || untrackedHint) {
    if (tracked) {
      await runGitStrict(workspace, ["checkout", "--", normalized], "撤销改动失败");
      return;
    }
    const realRoot = await fs.promises.realpath(workspace);
    const target = path.resolve(realRoot, normalized);
    if (!target.startsWith(`${realRoot}${path.sep}`)) {
      throw new GitActionError(400, "文件路径超出当前仓库范围");
    }
    const parentReal = await fs.promises.realpath(path.dirname(target));
    if (parentReal !== realRoot && !parentReal.startsWith(`${realRoot}${path.sep}`)) {
      throw new GitActionError(400, "文件路径超出当前仓库范围");
    }
    try {
      const stat = await fs.promises.lstat(target);
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        throw new GitActionError(400, "仅支持撤销单个文件");
      }
      await fs.promises.rm(target, { force: true });
    } catch (error) {
      if (error instanceof GitActionError) throw error;
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new GitActionError(400, "撤销改动失败");
      }
    }
    return;
  }
  await runGitStrict(workspace, ["checkout", "--", normalized], "撤销改动失败");
}

export async function commitStaged(workspace: string, message: string): Promise<DiffCommitResponse> {
  if (!(await isGitRepo(workspace))) throw new GitActionError(400, "当前目录不是 Git 仓库");
  const staged = await runGit(workspace, ["diff", "--cached", "--name-only"]);
  if (!staged.ok) throw new GitActionError(400, staged.message || "无法读取暂存区");
  if (!staged.stdout.trim()) {
    throw new GitActionError(409, "暂存区没有可提交的改动");
  }
  await runGitStrict(workspace, ["commit", "-m", message], "提交失败");
  const hash = await runGit(workspace, ["rev-parse", "--short", "HEAD"]);
  const summary = await runGit(workspace, ["log", "-1", "--pretty=%s"]);
  if (!hash.ok || !summary.ok) throw new GitActionError(400, "提交已完成，但无法读取结果");
  return { hash: hash.stdout.trim(), summary: summary.stdout.trim() };
}
