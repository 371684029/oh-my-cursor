import { describe, expect, it } from "vitest";
import { isAuthFailure } from "./keys.js";

describe("isAuthFailure", () => {
  it("matches auth, quota, and rate-limit signals", () => {
    expect(isAuthFailure("Error: unauthenticated API key")).toBe(true);
    expect(isAuthFailure("HTTP 429 too many requests")).toBe(true);
    expect(isAuthFailure("quota exceeded")).toBe(true);
    expect(isAuthFailure("invalid api key")).toBe(true);
  });

  it("ignores empty text and ordinary failures", () => {
    expect(isAuthFailure("")).toBe(false);
    expect(isAuthFailure("   ")).toBe(false);
    expect(isAuthFailure("Error: file not found")).toBe(false);
    expect(isAuthFailure("运行失败")).toBe(false);
  });
});
