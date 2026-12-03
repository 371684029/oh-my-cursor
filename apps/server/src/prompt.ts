import { spawnSync } from "node:child_process";
import type { ChatMode } from "@oh-my-cursor/protocol";

export interface PromptAttachment {
  name: string;
  kind: "image" | "file";
  path: string;
}

export function workspaceStatus(cwd: string): string {
  const result = spawnSync("git", ["status", "--short"], {
    cwd,
    encoding: "utf8",
    timeout: 2000,
  });
  if (result.error || result.status !== 0) return "当前目录不是 git 仓库。";
  const text = result.stdout.trim();
  if (!text) return "当前没有未提交的改动。";
  return `未提交的改动：\n${text.slice(0, 4000)}`;
}

function attachmentLines(attachments: PromptAttachment[]): string {
  if (attachments.length === 0) return "";
  const lines = attachments.map((item) => `- ${item.kind === "image" ? "图片" : "文件"} ${item.name}: ${item.path}`);
  return `用户附上了这些文件，请直接阅读：\n${lines.join("\n")}`;
}

export function composePrompt(input: {
  text: string;
  mode: ChatMode;
  attachments: PromptAttachment[];
  workspace: string;
}): string {
  const text = input.text.trim();
  const attached = attachmentLines(input.attachments);
  if (input.mode === "agent" || input.mode === "ask") {
    return [text, attached].filter(Boolean).join("\n\n");
  }
  if (input.mode === "plan") {
    return ["请先给出计划，先不要改文件。", text || "请根据当前仓库给出下一步计划。", attached]
      .filter(Boolean)
      .join("\n\n");
  }
  if (input.mode === "goal") {
    return [`/goal ${text || "完成当前仓库里还没做完的事"}`, "做到可以核对的结果再停，不要只给计划。", attached]
      .filter(Boolean)
      .join("\n\n");
  }
  if (input.mode === "debug") {
    return [`/debug ${text || "找出当前失败的原因"}`, "先确认怎么复现，再加最少的日志定位。", attached]
      .filter(Boolean)
      .join("\n\n");
  }
  return ["请审查代码，只列出问题、原因和建议，不要改文件。", workspaceStatus(input.workspace), text, attached]
    .filter(Boolean)
    .join("\n\n");
}
