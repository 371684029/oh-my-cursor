import { describe, expect, it } from "vitest";
import { addUsage, emptyUsage, formatUsageBrief, parseUsage } from "./usage.js";

describe("token usage", () => {
  it("parses usage from a result event", () => {
    expect(
      parseUsage({
        usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 1, cacheWriteTokens: 0 },
      }),
    ).toEqual({
      inputTokens: 10,
      outputTokens: 2,
      cacheReadTokens: 1,
      cacheWriteTokens: 0,
    });
  });

  it("adds usage totals", () => {
    const left = emptyUsage();
    const right = { inputTokens: 3, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
    expect(addUsage(left, right).inputTokens).toBe(3);
    expect(formatUsageBrief(right)).toContain("输入");
  });

  it("includes cache tokens when present", () => {
    const usage = { inputTokens: 1, outputTokens: 2, cacheReadTokens: 1000, cacheWriteTokens: 500 };
    const brief = formatUsageBrief(usage);
    expect(brief).toContain("缓存读");
    expect(brief).toContain("缓存写");
  });
});