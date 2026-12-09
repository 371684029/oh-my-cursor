import type { ChatMode } from "./types.js";
import { interpretCliLine, type CliLine } from "./parseCli.js";

export interface AgentTurnInput {
  prefix: string[];
  prompt: string;
  model: string;
  resumeId?: string;
  mode: ChatMode;
}

/** One local coding CLI. SessionRunner should not grow a switch per vendor. */
export interface AgentAdapter {
  id: string;
  nativeModes: readonly ChatMode[];
  buildArgs(input: AgentTurnInput): string[];
  parseLine(line: string): CliLine | null;
}

/**
 * Cursor `agent` and `grok` both speak stream-json today.
 * plan/ask/review map onto CLI flags. goal/debug stay on the agent flag
 * and are explained in the prompt, not as a slash command the CLI may ignore.
 */
export const streamJsonCliAdapter: AgentAdapter = {
  id: "stream-json",
  nativeModes: ["plan", "ask", "review"],
  buildArgs(input) {
    const args = [...input.prefix, "-p"];
    if (input.mode === "plan") args.push("--mode", "plan");
    else if (input.mode === "ask" || input.mode === "review") args.push("--mode", "ask");
    else args.push("--force");
    args.push("--output-format", "stream-json", "--stream-partial-output");
    if (input.model.trim()) args.push("--model", input.model.trim());
    if (input.resumeId) args.push("--resume", input.resumeId);
    args.push(input.prompt);
    return args;
  },
  parseLine: interpretCliLine,
};
