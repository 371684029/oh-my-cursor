import { describe, expect, it } from "vitest";
import type { Block } from "@oh-my-cursor/protocol";
import { priorTranscript } from "./priorTurns.js";

const hide = (text: string) => text.replaceAll("secret-value", "[redacted]");

describe("priorTranscript", () => {
  it("keeps earlier user and assistant text and drops the current user turn", () => {
    const blocks: Block[] = [
      { kind: "user", text: "第一句" },
      { kind: "event", event: { type: "assistant.delta", text: "收到第一句" } },
      { kind: "event", event: { type: "tool.started", toolCallId: "t", name: "读", args: { path: "a.ts" } } },
      { kind: "user", text: "第二句" },
    ];
    expect(priorTranscript(blocks, hide)).toBe("用户：第一句\n助手：收到第一句");
  });

  it("returns nothing when this is the first user turn", () => {
    expect(priorTranscript([{ kind: "user", text: "第一句" }], hide)).toBe("");
  });

  it("redacts secrets and keeps the newest text inside the limit", () => {
    const blocks: Block[] = [
      { kind: "user", text: "旧".repeat(13_000) },
      { kind: "event", event: { type: "assistant.delta", text: "密钥是 secret-value" } },
      { kind: "user", text: "现在" },
    ];
    const text = priorTranscript(blocks, hide);
    expect(text.length).toBeLessThanOrEqual(12_000);
    expect(text).toContain("[redacted]");
    expect(text).not.toContain("secret-value");
    expect(text.endsWith("助手：密钥是 [redacted]")).toBe(true);
  });
});
