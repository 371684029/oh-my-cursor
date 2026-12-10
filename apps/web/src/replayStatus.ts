import type { Block, SessionStatus } from "@oh-my-cursor/protocol";

/** Prefer the status the gateway just reported. Older replays fall back to the latest turn. */
export function statusAfterReplay(blocks: Block[], reported?: SessionStatus): SessionStatus {
  if (reported === "idle" || reported === "running" || reported === "done" || reported === "error") {
    return reported;
  }
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (!block) continue;
    if (block.kind === "user") return "running";
    if (block.kind === "event" && block.event.type === "session.finished") {
      return block.event.exitCode === 0 ? "done" : "error";
    }
  }
  return "idle";
}
