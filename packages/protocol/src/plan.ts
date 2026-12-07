import type { Block, ChatMode } from "./types.js";

export type PlanStatus = "draft" | "running" | "done" | "discarded";

export interface PlanSummary {
  id: string;
  sessionId: string;
  title: string;
  prompt: string;
  status: PlanStatus;
  createdAt: string;
  updatedAt: string;
}

export interface PlanDetail extends PlanSummary {
  body: string;
}

export function planTitle(prompt: string, body: string): string {
  const fromPrompt = prompt.replace(/\s+/g, " ").trim().slice(0, 40);
  if (fromPrompt) return fromPrompt;
  const line = body
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find(Boolean);
  return (line ?? "").slice(0, 40) || "未命名计划";
}

export function executePlanPrompt(plan: { title: string; body: string; prompt: string }): string {
  const parts = ["请按下面的计划执行。计划已经确定，不要再改计划本身。", plan.body.trim()];
  const prompt = plan.prompt.trim();
  if (prompt && prompt !== plan.title) parts.push(`用户当时的要求：${prompt}`);
  return parts.filter(Boolean).join("\n\n");
}

export function lastTurn(blocks: Block[]): { mode?: ChatMode; prompt: string; body: string } {
  let lastUser = -1;
  blocks.forEach((block, index) => {
    if (block.kind === "user") lastUser = index;
  });
  const user = lastUser >= 0 ? blocks[lastUser] : undefined;
  let body = "";
  for (const block of blocks.slice(lastUser + 1)) {
    if (block.kind === "event" && block.event.type === "assistant.delta") body += block.event.text;
  }
  return {
    mode: user?.kind === "user" ? user.mode : undefined,
    prompt: user?.kind === "user" ? user.text : "",
    body,
  };
}
