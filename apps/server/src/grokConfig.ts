import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ProviderApiBackend, StoredProvider } from "./provider.js";

export const PROVIDER_LOGICAL_NAME = "oh-my-cursor-gateway";
export const PROVIDER_ENV_KEY = "OH_MY_CURSOR_PROVIDER_KEY";
export const GROK_MARKER_BEGIN = "# >>> oh-my-cursor begin";
export const GROK_MARKER_END = "# >>> oh-my-cursor end";
export const GROK_MODELS_MARKER_BEGIN = "# >>> oh-my-cursor models begin";
export const GROK_MODELS_MARKER_END = "# >>> oh-my-cursor models end";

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
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content.endsWith("\n") ? content : `${content}\n`);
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

export function setDefaultModelInGrok(content: string, logicalName: string): string {
  const block = defaultModelsBlock(logicalName);
  const begin = content.indexOf(GROK_MODELS_MARKER_BEGIN);
  const end = content.indexOf(GROK_MODELS_MARKER_END);
  if (begin !== -1 && end !== -1 && end > begin) {
    const after = end + GROK_MODELS_MARKER_END.length;
    return `${content.slice(0, begin)}${block}${content.slice(after)}`;
  }
  const trimmed = content.trimEnd();
  if (!trimmed) return `${block}\n`;
  return `${trimmed}\n\n${block}\n`;
}

export function removeDefaultModelFromGrok(content: string): string {
  const begin = content.indexOf(GROK_MODELS_MARKER_BEGIN);
  const end = content.indexOf(GROK_MODELS_MARKER_END);
  if (begin === -1 || end === -1 || end < begin) return content;
  const after = end + GROK_MODELS_MARKER_END.length;
  return `${content.slice(0, begin).trimEnd()}\n${content.slice(after).replace(/^\n+/, "")}`.trimEnd();
}

export function grokDefaultIsOurs(content: string, logicalName: string): boolean {
  const begin = content.indexOf(GROK_MODELS_MARKER_BEGIN);
  const end = content.indexOf(GROK_MODELS_MARKER_END);
  if (begin === -1 || end === -1) return false;
  return content.slice(begin, end).includes(`default = "${logicalName}"`);
}