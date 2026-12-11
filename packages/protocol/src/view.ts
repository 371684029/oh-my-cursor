import type { Block, ViewItem, ViewTool } from "./types.js";

function toolResultText(result: unknown): string {
  if (!result || typeof result !== "object" || !("detail" in result)) return "";
  const detail = (result as { detail?: unknown }).detail;
  if (detail == null || detail === "") return "";
  const text = typeof detail === "string" ? detail : JSON.stringify(detail, null, 2);
  return text.length > 2000 ? `${text.slice(0, 2000)}…` : text;
}

function resultOk(result: unknown): boolean {
  if (result && typeof result === "object" && "ok" in result) {
    return Boolean((result as { ok?: unknown }).ok);
  }
  return true;
}

function findTool(items: ViewItem[], toolCallId: string): ViewTool | undefined {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const tools = items[index]?.tools ?? [];
    for (let toolIndex = tools.length - 1; toolIndex >= 0; toolIndex -= 1) {
      const tool = tools[toolIndex];
      if (tool?.id === toolCallId) return tool;
    }
  }
  return undefined;
}

export function blocksToView(blocks: Block[]): ViewItem[] {
  const items: ViewItem[] = [];
  const ensureAssistant = (): ViewItem => {
    const last = items[items.length - 1];
    if (last && last.role === "assistant") return last;
    const created: ViewItem = {
      id: `a-${items.length}`,
      role: "assistant",
      text: "",
      tools: [],
      files: [],
      attachments: [],
    };
    items.push(created);
    return created;
  };

  blocks.forEach((block, index) => {
    if (block.kind === "user") {
      items.push({
        id: `u-${index}`,
        role: "user",
        text: block.text,
        mode: block.mode,
        attachments: block.attachments ?? [],
        tools: [],
        files: [],
      });
      return;
    }
    const event = block.event;
    switch (event.type) {
      case "assistant.delta": {
        if (!event.text) break;
        ensureAssistant().text += event.text;
        break;
      }
      case "tool.started": {
        ensureAssistant().tools.push({
          id: event.toolCallId,
          name: event.name,
          args: event.args,
          status: "running",
          output: "",
        });
        break;
      }
      case "tool.output": {
        const tool = findTool(items, event.toolCallId);
        if (tool) tool.output += event.chunk;
        break;
      }
      case "tool.finished": {
        const tool = findTool(items, event.toolCallId);
        if (tool) {
          tool.status = resultOk(event.result) ? "done" : "error";
          if (!tool.output) tool.output = toolResultText(event.result);
        }
        break;
      }
      case "file.changed": {
        const lines = event.lines ?? [];
        ensureAssistant().files.push({
          path: event.path,
          op: event.op,
          added: event.added ?? lines.filter((line) => line.kind === "add").length,
          removed: event.removed ?? lines.filter((line) => line.kind === "del").length,
          lines,
          truncated: event.truncated,
        });
        break;
      }
      case "usage.reported": {
        const item = ensureAssistant();
        item.usageTurn = event.turn;
        item.usageTotals = event.totals;
        break;
      }
      case "plan.created": {
        ensureAssistant().planId = event.planId;
        break;
      }
      case "notice": {
        const label = event.severity === "warning" ? "警告" : event.severity === "error" ? "错误" : "提示";
        const detail = event.description ? `${event.title}：${event.description}` : event.title;
        items.push({
          id: `n-${index}`,
          role: "notice",
          text: `${label} ${detail}`,
          tools: [],
          files: [],
          attachments: [],
        });
        break;
      }
      case "session.error": {
        items.push({ id: `e-${index}`, role: "error", text: event.message, tools: [], files: [], attachments: [] });
        break;
      }
      default:
        break;
    }
  });
  return items;
}
