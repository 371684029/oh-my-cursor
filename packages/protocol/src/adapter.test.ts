import { describe, expect, it } from "vitest";
import { streamJsonCliAdapter } from "./adapter.js";

describe("streamJsonCliAdapter", () => {
  it("maps plan and ask onto native flags and leaves goal on force", () => {
    const plan = streamJsonCliAdapter.buildArgs({
      prefix: ["--verbose"],
      prompt: "改登录",
      model: "demo",
      mode: "plan",
    });
    expect(plan).toEqual(
      expect.arrayContaining(["--verbose", "-p", "--mode", "plan", "--model", "demo", "改登录"]),
    );
    expect(plan).not.toContain("--force");

    const goal = streamJsonCliAdapter.buildArgs({
      prefix: [],
      prompt: "做到可以核对",
      model: "",
      resumeId: "resume-1",
      mode: "goal",
    });
    expect(goal).toContain("--force");
    expect(goal).not.toContain("--mode");
    expect(goal).toContain("--resume");
    expect(goal.at(-1)).toBe("做到可以核对");
  });

  it("parses a stream-json assistant line", () => {
    const line = streamJsonCliAdapter.parseLine(
      JSON.stringify({
        type: "assistant",
        timestamp_ms: 1,
        message: { role: "assistant", content: [{ type: "text", text: "你好" }] },
      }),
    );
    expect(line?.effects).toEqual([{ type: "delta", text: "你好" }]);
  });
});
