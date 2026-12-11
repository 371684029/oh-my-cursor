import type { Block } from "@oh-my-cursor/protocol";

const PRIOR_LIMIT = 12_000;

export function priorTranscript(blocks: Block[], hide: (text: string) => string): string {
  let lastUser = -1;
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    if (blocks[index]?.kind === "user") {
      lastUser = index;
      break;
    }
  }
  const source = lastUser >= 0 ? blocks.slice(0, lastUser) : blocks;
  const turns: Array<{ role: "用户" | "助手"; text: string }> = [];
  let assistant = "";
  const flush = (): void => {
    const text = hide(assistant).trim();
    assistant = "";
    if (text) turns.push({ role: "助手", text });
  };
  for (const block of source) {
    if (block.kind === "user") {
      flush();
      const text = hide(block.text).trim();
      if (text) turns.push({ role: "用户", text });
      continue;
    }
    if (block.event.type === "assistant.delta" && block.event.text) assistant += block.event.text;
  }
  flush();
  return limitTurns(turns);
}

function limitTurns(turns: Array<{ role: "用户" | "助手"; text: string }>): string {
  const lines = turns.map((turn) => `${turn.role}：${turn.text}`);
  let start = 0;
  while (start < lines.length && lines.slice(start).join("\n").length > PRIOR_LIMIT) start += 1;
  let body = lines.slice(start).join("\n");
  if (body.length > PRIOR_LIMIT) body = body.slice(body.length - PRIOR_LIMIT);
  return body;
}
