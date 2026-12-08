import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  DIFF_STORE_LINES,
  parseGitDiff,
  type DiffBranchResponse,
  type DiffCommitResponse,
  type DiffLine,
  type FileDiff,
} from "@oh-my-cursor/protocol";

const MAX_UNTRACKED_FILES = 100;
const MAX_UNTRACKED_BYTES = 512 * 1024;

export class GitActionError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function runGitSafe(cwd: string, args: string[]): string {
  try {
    return execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      maxBuffer: 12 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    if (typeof stdout === "string") return stdout;
    return "";
  }
}

function runGitStrict(cwd: string, args: string[], fallbackMessage: string): string {
  try {
    return execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      maxBuffer: 12 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const stderr = (error as { stderr?: string | Buffer }).stderr;
    const detail = typeof stderr === "string" ? stderr.trim() : Buffer.isBuffer(stderr) ? stderr.toString("utf8").trim() : "";
    throw new GitActionError(400, detail ? `${fallbackMessage}：${detail.split(/\r?\n/)[0]}` : fallbackMessage);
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

function isGitRepo(cwd: string): boolean {
  try {
    execFileSync("git", ["-C", cwd, "rev-parse", "--is-inside-work-tree"], { stdio: "ignore" });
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

function listUntrackedFiles(cwd: string): FileDiff[] {
  const raw = runGitSafe(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (!raw) return [];
  const relPaths = raw.split("\0").filter(Boolean).slice(0, MAX_UNTRACKED_FILES);
  const files: FileDiff[] = [];
  let realRoot = cwd;
  try {
    realRoot = fs.realpathSync(cwd);
  } catch {
    return [];
  }

  for (const rel of relPaths) {
    const abs = path.resolve(realRoot, rel);
    if (!abs.startsWith(`${realRoot}${path.sep}`)) continue;
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(abs);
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
      buffer = fs.readFileSync(abs);
    } catch {
      continue;
    }
    // Skip binary files containing null bytes.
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

export function branchDiffFiles(workspace: string): DiffBranchResponse {
  const cwd = workspace;
  if (!isGitRepo(cwd)) {
    return { baseLabel: "当前目录不是 Git 仓库", files: [], staged: [], unstaged: [], hasStaged: false };
  }

  const staged = parseGitDiff(runGitSafe(cwd, ["diff", "--cached", "--no-color"])).map((file) => ({
    ...file,
    section: "staged" as const,
  }));
  const trackedUnstaged = parseGitDiff(runGitSafe(cwd, ["diff", "--no-color"])).map((file) => ({
    ...file,
    section: "unstaged" as const,
  }));
  const untracked = listUntrackedFiles(cwd);
  const unstaged = [...trackedUnstaged, ...untracked];

  if (staged.length > 0 || unstaged.length > 0) {
    return {
      baseLabel: "工作区未提交改动",
      files: [...staged, ...unstaged],
      staged,
      unstaged,
      hasStaged: staged.length > 0,
    };
  }

  const base = pickBaseRef(cwd);
  if (base !== "HEAD") {
    const branchPatch = runGitSafe(cwd, ["diff", `${base}...HEAD`, "--no-color"]);
    const branchFiles = parseGitDiff(branchPatch);
    if (branchFiles.length > 0) {
      return {
        baseLabel: `相对 ${base} 分支`,
        files: branchFiles,
        staged: [],
        unstaged: [],
        hasStaged: false,
      };
    }
  }

  return {
    baseLabel: "相对 HEAD（工作区干净）",
    files: [],
    staged: [],
    unstaged: [],
    hasStaged: false,
  };
}

export function stageFiles(workspace: string, options: { paths?: string[]; all?: boolean }): void {
  if (!isGitRepo(workspace)) throw new GitActionError(400, "当前目录不是 Git 仓库");
  if (options.all) {
    runGitStrict(workspace, ["add", "-A"], "暂存全部改动失败");
    return;
  }
  const normalized = (options.paths ?? []).map((item) => normalizeGitRelPath(workspace, item));
  if (normalized.length === 0) throw new GitActionError(400, "请选择要暂存的文件");
  runGitStrict(workspace, ["add", "--", ...normalized], "暂存文件失败");
}

export function unstageFiles(workspace: string, options: { paths?: string[]; all?: boolean }): void {
  if (!isGitRepo(workspace)) throw new GitActionError(400, "当前目录不是 Git 仓库");
  const hasHead = refExists(workspace, "HEAD");
  if (options.all) {
    if (hasHead) {
      runGitStrict(workspace, ["reset", "HEAD"], "取消暂存失败");
    } else {
      runGitStrict(workspace, ["rm", "--cached", "-r", "--ignore-unmatch", "."], "取消暂存失败");
    }
    return;
  }
  const normalized = (options.paths ?? []).map((item) => normalizeGitRelPath(workspace, item));
  if (normalized.length === 0) throw new GitActionError(400, "请选择要取消暂存的文件");
  if (hasHead) {
    runGitStrict(workspace, ["reset", "HEAD", "--", ...normalized], "取消暂存失败");
  } else {
    runGitStrict(workspace, ["rm", "--cached", "-r", "--ignore-unmatch", "--", ...normalized], "取消暂存失败");
  }
}

function isTrackedByGit(cwd: string, relPath: string): boolean {
  try {
    execFileSync("git", ["-C", cwd, "ls-files", "--error-unmatch", "--", relPath], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function discardFile(workspace: string, relPath: string, untrackedHint = false): void {
  if (!isGitRepo(workspace)) throw new GitActionError(400, "当前目录不是 Git 仓库");
  const normalized = normalizeGitRelPath(workspace, relPath);
  const tracked = isTrackedByGit(workspace, normalized);
  if (!tracked || untrackedHint) {
    if (tracked) {
      runGitStrict(workspace, ["checkout", "--", normalized], "撤销改动失败");
      return;
    }
    const realRoot = fs.realpathSync(workspace);
    const target = path.resolve(realRoot, normalized);
    if (!target.startsWith(`${realRoot}${path.sep}`)) {
      throw new GitActionError(400, "文件路径超出当前仓库范围");
    }
    const parentReal = fs.realpathSync(path.dirname(target));
    if (parentReal !== realRoot && !parentReal.startsWith(`${realRoot}${path.sep}`)) {
      throw new GitActionError(400, "文件路径超出当前仓库范围");
    }
    if (fs.existsSync(target)) {
      const stat = fs.lstatSync(target);
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        throw new GitActionError(400, "仅支持撤销单个文件");
      }
      fs.rmSync(target, { force: true });
    }
    return;
  }
  runGitStrict(workspace, ["checkout", "--", normalized], "撤销改动失败");
}

export function commitStaged(workspace: string, message: string): DiffCommitResponse {
  if (!isGitRepo(workspace)) throw new GitActionError(400, "当前目录不是 Git 仓库");
  const stagedNames = runGitSafe(workspace, ["diff", "--cached", "--name-only"]).trim();
  if (!stagedNames) {
    throw new GitActionError(409, "暂存区没有可提交的改动");
  }
  runGitStrict(workspace, ["commit", "-m", message], "提交失败");
  const hash = runGitSafe(workspace, ["rev-parse", "--short", "HEAD"]).trim();
  const summary = runGitSafe(workspace, ["log", "-1", "--pretty=%s"]).trim();
  return { hash, summary };
}