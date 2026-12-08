import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { StoredProvider } from "./provider.js";
import { writeFileAtomic } from "./store.js";

export const PROVIDER_LOGICAL_NAME = "oh-my-cursor-gateway";
export const PROVIDER_ENV_KEY = "OH_MY_CURSOR_PROVIDER_KEY";
export const GROK_MARKER_BEGIN = "# >>> oh-my-cursor begin";
export const GROK_MARKER_END = "# >>> oh-my-cursor end";
export const GROK_MODELS_MARKER_BEGIN = "# >>> oh-my-cursor models begin";
export const GROK_MODELS_MARKER_END = "# >>> oh-my-cursor models end";
const INLINE_DEFAULT_TAG = "# oh-my-cursor managed default";

export function grokConfigPath(): string {
  const override = process.env.OH_MY_CURSOR_GROK_CONFIG?.trim();
  if (override) return override;
  return path.join(os.homedir(), ".grok", "config.toml");
}

export function readGrokConfigFile(): string {
  const file = grokConfigPath();
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

export function writeGrokConfigFile(content: string): void {
  const file = grokConfigPath();
  writeFileAtomic(file, content.endsWith("\n") ? content : `${content}\n`);
}

function escapeTomlString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function providerTomlBlock(provider: StoredProvider): string {
  const backend = provider.apiBackend || "chat_completions";
  const name = provider.name.trim() || "oh-my-cursor";
  return `${GROK_MARKER_BEGIN}
[model.${PROVIDER_LOGICAL_NAME}]
model = "${escapeTomlString(provider.modelId)}"
base_url = "${escapeTomlString(provider.baseUrl)}"
name = "${escapeTomlString(name)}"
env_key = "${PROVIDER_ENV_KEY}"
api_backend = "${backend}"
context_window = 200000
${GROK_MARKER_END}`;
}

export function mergeProviderIntoGrok(content: string, provider: StoredProvider): string {
  const block = providerTomlBlock(provider);
  const begin = content.indexOf(GROK_MARKER_BEGIN);
  const end = content.indexOf(GROK_MARKER_END);
  if (begin !== -1 && end !== -1 && end > begin) {
    const after = end + GROK_MARKER_END.length;
    return `${content.slice(0, begin)}${block}${content.slice(after)}`;
  }
  const trimmed = content.trimEnd();
  if (!trimmed) return `${block}\n`;
  return `${trimmed}\n\n${block}\n`;
}

export function removeProviderFromGrok(content: string): string {
  const begin = content.indexOf(GROK_MARKER_BEGIN);
  const end = content.indexOf(GROK_MARKER_END);
  if (begin === -1 || end === -1 || end < begin) return content;
  const after = end + GROK_MARKER_END.length;
  return `${content.slice(0, begin).trimEnd()}\n${content.slice(after).replace(/^\n+/, "")}`.trimEnd();
}

export function defaultModelsBlock(logicalName: string): string {
  return `${GROK_MODELS_MARKER_BEGIN}
[models]
default = "${logicalName}"
${GROK_MODELS_MARKER_END}`;
}

function stripManagedModelsBlock(content: string): string {
  const begin = content.indexOf(GROK_MODELS_MARKER_BEGIN);
  const end = content.indexOf(GROK_MODELS_MARKER_END);
  if (begin === -1 || end === -1 || end < begin) return content;
  const after = end + GROK_MODELS_MARKER_END.length;
  return `${content.slice(0, begin).trimEnd()}\n${content.slice(after).replace(/^\n+/, "")}`.trimEnd();
}

function findModelsSection(lines: string[]): { headerIndex: number; endIndex: number } | null {
  const headerIndex = lines.findIndex((line) => /^\s*\[models\]\s*(?:#.*)?$/.test(line));
  if (headerIndex === -1) return null;
  let endIndex = lines.length;
  for (let i = headerIndex + 1; i < lines.length; i += 1) {
    if (/^\s*\[/.test(lines[i]!)) {
      endIndex = i;
      break;
    }
  }
  return { headerIndex, endIndex };
}

export function setDefaultModelInGrok(content: string, logicalName: string): string {
  const cleaned = stripManagedModelsBlock(content);
  const lines = cleaned.split(/\r?\n/);
  const existing = findModelsSection(lines);
  if (existing) {
    const managedLine = `default = "${escapeTomlString(logicalName)}" ${INLINE_DEFAULT_TAG}`;
    let replaced = false;
    for (let i = existing.headerIndex + 1; i < existing.endIndex; i += 1) {
      if (/^\s*default\s*=/.test(lines[i]!)) {
        lines[i] = managedLine;
        replaced = true;
        break;
      }
    }
    if (!replaced) {
      lines.splice(existing.headerIndex + 1, 0, managedLine);
    }
    return `${lines.join("\n").trimEnd()}\n`;
  }

  const block = defaultModelsBlock(logicalName);
  const trimmed = cleaned.trimEnd();
  if (!trimmed) return `${block}\n`;
  return `${trimmed}\n\n${block}\n`;
}

export function removeDefaultModelFromGrok(content: string): string {
  const withoutBlock = stripManagedModelsBlock(content);
  const lines = withoutBlock.split(/\r?\n/);
  const existing = findModelsSection(lines);
  if (existing) {
    const filtered = lines.filter((line, index) => {
      if (index <= existing.headerIndex || index >= existing.endIndex) return true;
      return !line.includes(INLINE_DEFAULT_TAG);
    });
    return filtered.join("\n").trimEnd();
  }
  return withoutBlock;
}

export function grokDefaultIsOurs(content: string, logicalName: string): boolean {
  const target = `default = "${escapeTomlString(logicalName)}"`;
  const begin = content.indexOf(GROK_MODELS_MARKER_BEGIN);
  const end = content.indexOf(GROK_MODELS_MARKER_END);
  if (begin !== -1 && end !== -1 && end > begin) {
    return content.slice(begin, end).includes(target);
  }
  const lines = content.split(/\r?\n/);
  const existing = findModelsSection(lines);
  if (!existing) return false;
  return lines
    .slice(existing.headerIndex + 1, existing.endIndex)
    .some((line) => line.includes(INLINE_DEFAULT_TAG) && line.includes(target));
}

export function validateTomlStructure(content: string): { ok: true } | { ok: false; message: string } {
  const seenTables = new Set<string>();
  const lines = content.split(/\r?\n/);
  let inMultilineBasic = false;
  let inMultilineLiteral = false;
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i]!;
    const trimmed = raw.trim();
    if (inMultilineBasic) {
      if (trimmed.includes('"""')) inMultilineBasic = false;
      continue;
    }
    if (inMultilineLiteral) {
      if (trimmed.includes("'''")) inMultilineLiteral = false;
      continue;
    }
    if (!trimmed || trimmed.startsWith("#")) continue;

    // Table header: [section] or [[array_table]]
    if (trimmed.startsWith("[")) {
      const arrayMatch = /^\[\[([^\]]+)\]\]\s*(?:#.*)?$/.exec(trimmed);
      if (arrayMatch) continue;
      const tableMatch = /^\[([^\[\]]+)\]\s*(?:#.*)?$/.exec(trimmed);
      if (!tableMatch) {
        return { ok: false, message: `第 ${i + 1} 行 TOML 表头格式无效` };
      }
      const tableName = tableMatch[1]!.trim();
      if (!tableName) {
        return { ok: false, message: `第 ${i + 1} 行 TOML 表名不能为空` };
      }
      if (seenTables.has(tableName)) {
        return { ok: false, message: `第 ${i + 1} 行存在重复的 TOML 表头 [${tableName}]` };
      }
      seenTables.add(tableName);
      continue;
    }

    // Track multiline string start
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) {
      // Allow array/inline continuation lines (], }, comma-separated values)
      if (/^[\]},"]|^['0-9tf\[]/.test(trimmed)) continue;
      return { ok: false, message: `第 ${i + 1} 行 TOML 语法无效` };
    }
    const valuePart = trimmed.slice(eqIndex + 1).trim();
    if (valuePart.startsWith('"""') && !valuePart.slice(3).includes('"""')) {
      inMultilineBasic = true;
      continue;
    }
    if (valuePart.startsWith("'''") && !valuePart.slice(3).includes("'''")) {
      inMultilineLiteral = true;
      continue;
    }
    if (valuePart.startsWith('"')) {
      // Verify matching unescaped closing quote
      let closed = false;
      for (let j = 1; j < valuePart.length; j += 1) {
        if (valuePart[j] === "\\") {
          j += 1;
          continue;
        }
        if (valuePart[j] === '"') {
          closed = true;
          break;
        }
      }
      if (!closed) {
        return { ok: false, message: `第 ${i + 1} 行字符串缺少闭合引号` };
      }
    }
  }
  if (inMultilineBasic || inMultilineLiteral) {
    return { ok: false, message: "多行字符串缺少闭合引号" };
  }
  return { ok: true };
}
