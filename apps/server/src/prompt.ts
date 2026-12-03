import { PROMPT_PREFIX } from "@oh-my-cursor/protocol";

export function wrapPrompt(userText: string): string {
  return `${PROMPT_PREFIX}\n\n${userText}`;
}

export function buildAgentArgs(prompt: string, model: string): string[] {
  const args = [
    "-p",
    "--force",
    "--output-format",
    "stream-json",
    "--stream-partial-output",
  ];
  if (model.trim()) {
    args.push("--model", model.trim());
  }
  args.push(prompt);
  return args;
}

const MODEL_PATTERN = /^[\w.:@+\-/]+$/;

export function normalizeModel(model: string | undefined): string | null {
  const trimmed = (model ?? "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("-") || !MODEL_PATTERN.test(trimmed)) return null;
  return trimmed;
}
