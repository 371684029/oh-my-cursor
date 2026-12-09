import { describe, expect, it } from "vitest";
import { composePrompt } from "./prompt.js";

describe("composePrompt", () => {
  it("leaves an agent message unchanged when nothing is attached", async () => {
    expect(await composePrompt({ text: "你好", mode: "agent", attachments: [], workspace: "/tmp" })).toBe("你好");
  });

  it("asks for a plan without applying it", async () => {
    const prompt = await composePrompt({ text: "改登录", mode: "plan", attachments: [], workspace: "/tmp" });
    expect(prompt.startsWith("请先给出计划，先不要改文件。")).toBe(true);
    expect(prompt).toContain("改登录");
  });

  it("states a goal and a debug task without a slash command", async () => {
    const goal = await composePrompt({ text: "把登录改成中文", mode: "goal", attachments: [], workspace: "/tmp" });
    expect(goal).toContain("目标：把登录改成中文");
    expect(goal).toContain("做到可以核对的结果再停");
    expect(goal).not.toContain("/goal");
    const debug = await composePrompt({ text: "按钮点了没反应", mode: "debug", attachments: [], workspace: "/tmp" });
    expect(debug).toContain("现象：按钮点了没反应");
    expect(debug).toContain("先确认怎么复现");
    expect(debug).not.toContain("/debug");
  });

  it("puts review instructions and file paths in the prompt", async () => {
    const prompt = await composePrompt({
      text: "",
      mode: "review",
      attachments: [{ name: "dot.png", kind: "image", path: "/tmp/dot.png" }],
      workspace: "/tmp",
    });
    expect(prompt).toContain("请审查代码，只列出问题、原因和建议，不要改文件。");
    expect(prompt).toContain("图片 dot.png: /tmp/dot.png");
  });
});
