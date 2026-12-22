import type { Block } from "./types.js";

export interface DiffLine {
  kind: "add" | "del" | "ctx";
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface FileDiff {
  path: string;
  op: "create" | "modify" | "delete";
  added: number;
  removed: number;
  lines: DiffLine[];
  truncated?: boolean;
  section?: "staged" | "unstaged";
  untracked?: boolean;
}

export const DIFF_DISPLAY_LINES = 200;
export const DIFF_STORE_LINES = 2000;
const MAX_LINES = DIFF_STORE_LINES;
const DIFF_KEYS = ["diffString", "diff", "unifiedDiff", "patch"];
const BEFORE_KEYS = ["old_string", "oldString", "original", "before"];
const AFTER_KEYS = ["new_string", "newString", "contents", "content", "after", "fileText"];

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function textField(record: Record<string, unknown> | null, keys: string[]): string {
  if (!record) return "";
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return "";
}

function numberField(record: Record<string, unknown> | null, keys: string[]): number {
  if (!record) return 0;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  }
  return 0;
}

export function parseUnifiedDiff(raw: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let oldLine: number | undefined;
  let newLine: number | undefined;
  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith("@@")) {
      const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (hunk) {
        oldLine = Number(hunk[1]);
        newLine = Number(hunk[2]);
      }
      continue;
    }
    if (
      line.startsWith("---") ||
      line.startsWith("+++") ||
      line.startsWith("diff ") ||
      line.startsWith("index ") ||
      line.startsWith("\\")
    ) {
      continue;
    }
    if (line.startsWith("+")) {
      const entry: DiffLine = { kind: "add", text: line.slice(1) };
      if (newLine !== undefined) {
        entry.newLine = newLine;
        newLine += 1;
      }
      lines.push(entry);
    } else if (line.startsWith("-")) {
      const entry: DiffLine = { kind: "del", text: line.slice(1) };
      if (oldLine !== undefined) {
        entry.oldLine = oldLine;
        oldLine += 1;
      }
      lines.push(entry);
    } else if (line.startsWith(" ")) {
      const entry: DiffLine = { kind: "ctx", text: line.slice(1) };
      if (oldLine !== undefined) {
        entry.oldLine = oldLine;
        oldLine += 1;
      }
      if (newLine !== undefined) {
        entry.newLine = newLine;
        newLine += 1;
      }
      lines.push(entry);
    }
    if (lines.length >= MAX_LINES) break;
  }
  return lines;
}

const DIFF_TEXT_MAX_LINES = 400;

export function diffTextsWithMeta(before: string, after: string): { lines: DiffLine[]; truncated: boolean } {
  const rawLeft = before.split(/\r?\n/);
  const rawRight = after.split(/\r?\n/);
  const left = rawLeft.slice(0, DIFF_TEXT_MAX_LINES);
  const right = rawRight.slice(0, DIFF_TEXT_MAX_LINES);
  let truncated = rawLeft.length > DIFF_TEXT_MAX_LINES || rawRight.length > DIFF_TEXT_MAX_LINES;
  const n = left.length;
  const m = right.length;
  const scores: number[][] = Array.from({ length: n + 1 }, () => Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      scores[i][j] = left[i] === right[j] ? scores[i + 1][j + 1] + 1 : Math.max(scores[i + 1][j], scores[i][j + 1]);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m && lines.length < MAX_LINES) {
    if (left[i] === right[j]) {
      lines.push({ kind: "ctx", text: left[i] ?? "", oldLine: i + 1, newLine: j + 1 });
      i += 1;
      j += 1;
    } else if (scores[i + 1][j] >= scores[i][j + 1]) {
      lines.push({ kind: "del", text: left[i] ?? "", oldLine: i + 1 });
      i += 1;
    } else {
      lines.push({ kind: "add", text: right[j] ?? "", newLine: j + 1 });
      j += 1;
    }
  }
  while (i < n && lines.length < MAX_LINES) {
    lines.push({ kind: "del", text: left[i] ?? "", oldLine: i + 1 });
    i += 1;
  }
  while (j < m && lines.length < MAX_LINES) {
    lines.push({ kind: "add", text: right[j] ?? "", newLine: j + 1 });
    j += 1;
  }
  if (i < n || j < m) truncated = true;
  return { lines, truncated };
}

export function diffTexts(before: string, after: string): DiffLine[] {
  return diffTextsWithMeta(before, after).lines;
}

function withCounts(
  path: string,
  op: FileDiff["op"],
  lines: DiffLine[],
  added: number,
  removed: number,
  truncated = false,
): FileDiff {
  const countedAdded = lines.filter((line) => line.kind === "add").length;
  const countedRemoved = lines.filter((line) => line.kind === "del").length;
  return {
    path,
    op,
    added: lines.length > 0 ? countedAdded : added,
    removed: lines.length > 0 ? countedRemoved : removed,
    lines,
    truncated: truncated || undefined,
  };
}

function toolKindFromName(key: string): "write" | "edit" | "delete" | undefined {
  const normalized = key.trim().toLowerCase().replace(/[^a-z]/g, "");
  if (normalized === "writetoolcall" || normalized === "write" || normalized === "createfile") return "write";
  if (
    normalized === "edittoolcall" ||
    normalized === "edit" ||
    normalized === "strreplace" ||
    normalized === "searchreplace" ||
    normalized === "applypatch"
  ) {
    return "edit";
  }
  if (normalized === "deletetoolcall" || normalized === "delete" || normalized === "deletefile") return "delete";
  return undefined;
}

export function fileChangeFromTool(key: string, args: unknown, result: unknown): FileDiff | undefined {
  const kind = toolKindFromName(key);
  if (!kind) return undefined;
  const argRecord = asRecord(args);
  const resultRecord = asRecord(result);
  const success = asRecord(resultRecord?.success);
  const pathValue = textField(success, ["path"]) || textField(argRecord, ["path"]);
  if (!pathValue) return undefined;
  const diffText = textField(success, DIFF_KEYS) || textField(argRecord, DIFF_KEYS) || textField(resultRecord, DIFF_KEYS);
  const before = textField(argRecord, BEFORE_KEYS) || textField(success, BEFORE_KEYS);
  const after = textField(argRecord, AFTER_KEYS) || textField(success, AFTER_KEYS);
  let lines: DiffLine[] = [];
  let textTruncated = false;
  if (diffText) {
    lines = parseUnifiedDiff(diffText);
  } else if (before || after) {
    const computed = diffTextsWithMeta(before, after);
    lines = computed.lines;
    textTruncated = computed.truncated;
  }
  const added = numberField(success, ["linesAdded", "linesCreated"]);
  const removed = numberField(success, ["linesRemoved", "linesDeleted"]);
  const truncated = textTruncated || lines.length >= MAX_LINES;
  if (kind === "delete") return withCounts(pathValue, "delete", lines, added, removed, truncated);
  if (kind === "write") {
    const op = lines.some((line) => line.kind === "del") ? "modify" : lines.some((line) => line.kind === "add") ? "create" : "modify";
    return withCounts(pathValue, op, lines, added, removed, truncated);
  }
  return withCounts(pathValue, "modify", lines, added, removed, truncated);
}

function inferOpFromGit(header: string, body: string, lines: DiffLine[]): FileDiff["op"] {
  if (header.includes(" a/dev/null ") || body.includes("--- /dev/null")) return "create";
  if (header.includes(" b/dev/null ") || body.includes("+++ /dev/null")) return "delete";
  if (lines.some((line) => line.kind === "del") && lines.some((line) => line.kind === "add")) return "modify";
  if (lines.some((line) => line.kind === "add")) return "create";
  if (lines.some((line) => line.kind === "del")) return "delete";
  return "modify";
}

export function parseGitDiff(output: string): FileDiff[] {
  const text = output.trim();
  if (!text) return [];
  const chunks = text.split(/^diff --git /m).filter((chunk) => chunk.trim().length > 0);
  return chunks.map((chunk) => {
    const newline = chunk.indexOf("\n");
    const header = newline === -1 ? chunk : chunk.slice(0, newline);
    const body = newline === -1 ? "" : chunk.slice(newline + 1);
    const pathMatch = header.match(/\sb\/(.+)$/);
    const path = (pathMatch?.[1] ?? header).replace(/^"+|"+$/g, "");
    const lines = parseUnifiedDiff(body);
    const added = lines.filter((line) => line.kind === "add").length;
    const removed = lines.filter((line) => line.kind === "del").length;
    return {
      path,
      op: inferOpFromGit(header, body, lines),
      added,
      removed,
      lines,
      truncated: lines.length >= MAX_LINES,
    };
  });
}

export function sessionDiffFiles(blocks: Block[]): FileDiff[] {
  const files: FileDiff[] = [];
  for (const block of blocks) {
    if (block.kind !== "event" || block.event.type !== "file.changed") continue;
    const event = block.event;
    const lines = event.lines ?? [];
    files.push({
      path: event.path,
      op: event.op,
      added: event.added ?? lines.filter((line) => line.kind === "add").length,
      removed: event.removed ?? lines.filter((line) => line.kind === "del").length,
      lines,
      truncated: event.truncated,
    });
  }
  return files;
}

const REFERENCE_MAX_LINES = 60;
const REFERENCE_MAX_CHARS = 6000;

export function formatDiffReference(file: FileDiff, selectedIndices?: number[]): string {
  const uniqueSorted =
    selectedIndices && selectedIndices.length > 0
      ? [...new Set(selectedIndices)]
          .filter((index) => Number.isInteger(index) && index >= 0 && index < file.lines.length)
          .sort((a, b) => a - b)
      : [];
  const chosen =
    uniqueSorted.length > 0
      ? uniqueSorted.slice(0, REFERENCE_MAX_LINES).map((index) => file.lines[index]!)
      : file.lines.slice(0, REFERENCE_MAX_LINES);
  const rawBody = chosen
    .map((line) => `${line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}${line.text}`)
    .join("\n");
  const clipped = rawBody.length > REFERENCE_MAX_CHARS ? `${rawBody.slice(0, REFERENCE_MAX_CHARS)}\n…（已截断）` : rawBody;
  const header =
    uniqueSorted.length > 0
      ? `请参考 @${file.path} 中选中的改动片段（共 ${uniqueSorted.length} 行）并帮我调整：`
      : `请参考 @${file.path} 的以下改动并帮我调整：`;
  if (!clipped) return `${header}\n`;
  return `${header}\n\n\`\`\`diff\n${clipped}\n\`\`\`\n`;
}
