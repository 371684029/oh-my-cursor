import { describe, expect, it } from "vitest";
import { contextPercent, formatContextShare } from "./context.js";

describe("context window estimate", () => {
  it("uses the default limit when the model is empty", () => {
    expect(contextPercent("", 20_000)).toBe(10);
  });

  it("returns nothing for an unknown model", () => {
    expect(contextPercent("mystery", 20_000)).toBeNull();
    expect(formatContextShare("mystery", 20_000)).toBe("");
  });

  it("does not round a tiny share down to zero", () => {
    expect(formatContextShare("", 120)).toBe("不足 1%");
    expect(formatContextShare("composer-1", 120)).toBe("不足 1%");
    expect(formatContextShare("gpt-4.1", 20_000)).toBe("2%");
  });

  it("estimates grok models with the default limit", () => {
    expect(contextPercent("grok-4.7-high", 20_000)).toBe(10);
    expect(contextPercent("cursor-grok-4.6", 40_000)).toBe(20);
  });
});
