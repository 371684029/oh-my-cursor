import type { AgentEvent, Block } from "@oh-my-cursor/protocol";

/**
 * Appends an incoming agent event to the session block list, coalescing
 * consecutive `assistant.delta` chunks so long streams do not explode memory
 * or trigger repeated full-transcript scans.
 */
export function appendEventBlock(blocks: Block[], event: AgentEvent): Block[] {
  if (event.type === "assistant.delta") {
    if (!event.text) return blocks;
    const last = blocks[blocks.length - 1];
    if (last?.kind === "event" && last.event.type === "assistant.delta") {
      const next = blocks.slice(0, -1);
      next.push({ kind: "event", event: { type: "assistant.delta", text: last.event.text + event.text } });
      return next;
    }
  }
  return [...blocks, { kind: "event", event }];
}
