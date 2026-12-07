import { describe, expect, it } from "vitest";
import { executePlanPrompt, lastTurn, planTitle } from "./plan.js";
import type { Block } from "./types.js";

describe("plans", () => {
  it("names a plan from the user sentence", () => {
    expect(planTitle("改登录页的错误提示", "")).toBe("改登录页的错误提示");
    expect(planTitle("", "第一步\n第二步")).toBe("第一步");
    expect(planTitle("", "")).toBe("未命名计划");
  });

  it("omits the original request when it is already the title", () => {
    const same = executePlanPrompt({ title: "改登录", body: "1. 改表单", prompt: "改登录" });
    expect(same).not.toContain("用户当时的要求");
    expect(same).toContain("1. 改表单");
    const longer = executePlanPrompt({
      title: "改登录页的错误提示，并且补上",
      body: "1. 改表单",
      prompt: "改登录页的错误提示，并且补上校验",
    });
    expect(longer).toContain("用户当时的要求：改登录页的错误提示，并且补上校验");
  });

  it("reads the assistant text after the latest user turn", () => {
    const blocks: Block[] = [
      { kind: "user", text: "先写计划", mode: "plan" },
      { kind: "event", event: { type: "assistant.delta", text: "第一步" } },
      { kind: "user", text: "再问一句", mode: "ask" },
      { kind: "event", event: { type: "assistant.delta", text: "看这里" } },
    ];
    expect(lastTurn(blocks)).toEqual({ mode: "ask", prompt: "再问一句", body: "看这里" });
  });
});