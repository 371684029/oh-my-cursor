import { describe, expect, it } from "vitest";
import { contextPercent } from "./context.js";

describe("context window estimate", () => {
  it("uses the default limit when the model is empty", () => {
    expect(contextPercent("", 20_000)).toBe(10);
  });

  it("returns nothing for an unknown model", () => {
    expect(contextPercent("mystery", 20_000)).toBeNull();
  });
});
