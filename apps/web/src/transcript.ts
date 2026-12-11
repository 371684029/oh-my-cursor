import { blocksToView, type Block, type SessionResponse } from "@oh-my-cursor/protocol";

export function transcriptFromBlocks(blocks: Block[]): string {
  const view = blocksToView(blocks);
  return view
    .map((item) => {
      const role = item.role === "user" ? "用户" : item.role === "assistant" ? "助手" : item.role === "notice" ? "提示" : "错误";
      const body = item.text || item.files.map((file) => `${file.op} ${file.path}`).join("\n");
      return `【${role}】\n${body}`;
    })
    .join("\n\n");
}

export function downloadSessionJson(session: SessionResponse): void {
  const blob = new Blob([JSON.stringify(session, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `oh-my-cursor-${session.id}.json`;
  link.click();
  URL.revokeObjectURL(url);
}