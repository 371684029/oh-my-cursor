import { diffTextsWithMeta, fileChangeFromTool, type FileDiff } from "@oh-my-cursor/protocol";

export interface ToolTrack {
  name?: string | null;
  title?: string | null;
  kind?: string | null;
  locations?: Array<{ path?: string | null }> | null;
  rawInput?: unknown;
  rawOutput?: unknown;
  content?: unknown[] | null;
  started: boolean;
  finished: boolean;
}

export interface ToolNoteInput {
  toolCallId: string;
  name?: string | null;
  title?: string | null;
  kind?: string | null;
  status?: string | null;
  locations?: Array<{ path?: string | null }> | null;
  rawInput?: unknown;
  rawOutput?: unknown;
  content?: unknown[] | null;
}

export interface ToolNote {
  started?: { name: string | null; title: string | null; args: unknown };
  finished?: { name: string | null; title: string | null; result: unknown; files: FileDiff[] };
}

export function filesFromToolUpdate(input: {
  name?: string | null;
  kind?: string | null;
  locations?: Array<{ path?: string | null }> | null;
  rawInput?: unknown;
  rawOutput?: unknown;
  content?: unknown[] | null;
}): FileDiff[] {
  const fromContent = diffsFromContent(input.content);
  if (fromContent.length > 0) return fromContent;
  if (input.name) {
    const named = fileChangeFromTool(input.name, input.rawInput, input.rawOutput);
    if (named) return [named];
  }
  if (input.kind !== "edit" && input.kind !== "delete" && input.kind !== "move") return [];
  const op: FileDiff["op"] = input.kind === "delete" ? "delete" : "modify";
  const seen = new Set<string>();
  const files: FileDiff[] = [];
  for (const location of input.locations ?? []) {
    const path = typeof location?.path === "string" ? location.path.trim() : "";
    if (!path || seen.has(path)) continue;
    seen.add(path);
    files.push({ path, op, added: 0, removed: 0, lines: [] });
  }
  return files;
}

export function noteToolCall(tools: Map<string, ToolTrack>, input: ToolNoteInput): ToolNote {
  let track = tools.get(input.toolCallId);
  if (!track) {
    track = { started: false, finished: false };
    tools.set(input.toolCallId, track);
  }
  if (input.name) track.name = input.name;
  if (input.title) track.title = input.title;
  if (input.kind) track.kind = input.kind;
  if (input.locations) track.locations = input.locations;
  if (input.rawInput !== undefined) track.rawInput = input.rawInput;
  if (input.rawOutput !== undefined) track.rawOutput = input.rawOutput;
  if (input.content) track.content = input.content;

  const note: ToolNote = {};
  if (!track.started) {
    track.started = true;
    note.started = { name: track.name ?? null, title: track.title ?? null, args: track.rawInput ?? {} };
  }
  if ((input.status === "completed" || input.status === "failed") && !track.finished) {
    track.finished = true;
    note.finished = {
      name: track.name ?? null,
      title: track.title ?? null,
      result: track.rawOutput ?? {},
      files: filesFromToolUpdate(track),
    };
  }
  return note;
}

function diffsFromContent(content: unknown[] | null | undefined): FileDiff[] {
  if (!Array.isArray(content)) return [];
  const files: FileDiff[] = [];
  for (const item of content) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (record.type !== "diff" || typeof record.path !== "string" || !record.path.trim()) continue;
    const oldText = typeof record.oldText === "string" ? record.oldText : "";
    const newText = typeof record.newText === "string" ? record.newText : "";
    const { lines, truncated } = diffTextsWithMeta(oldText, newText);
    const op: FileDiff["op"] = !oldText && newText ? "create" : !newText && oldText ? "delete" : "modify";
    files.push({
      path: record.path.trim(),
      op,
      added: lines.filter((line) => line.kind === "add").length,
      removed: lines.filter((line) => line.kind === "del").length,
      lines,
      truncated: truncated || undefined,
    });
  }
  return files;
}
