import { describe, expect, it } from "vitest";
import { composePrompt } from "./prompt.js";

describe("composePrompt", () => {
  it("leaves an agent message unchanged when nothing is attached", () => {
    expect(composePrompt({ text: "你好", mode: "agent", attachments: [], workspace: "/tmp" })).toBe("你好");
  });

  it("asks for a plan without applying it", () => {
    const prompt = composePrompt({ text: "改登录", mode: "plan", attachments: [], workspace: "/tmp" });
    expect(prompt.startsWith("请先给出计划，先不要改文件。")).toBe(true);
    expect(prompt).toContain("改登录");
  });

  it("starts a goal and a debug turn with the slash command", () => {
    expect(composePrompt({ text: "把登录改成中文", mode: "goal", attachments: [], workspace: "/tmp" })).toContain(
      "/goal 把登录改成中文",
    );
    expect(composePrompt({ text: "按钮点了没反应", mode: "debug", attachments: [], workspace: "/tmp" })).toContain(
      "/debug 按钮点了没反应",
    );
  });

  it("puts review instructions and file paths in the prompt", () => {
    const prompt = composePrompt({
      text: "",
      mode: "review",
      attachments: [{ name: "dot.png", kind: "image", path: "/tmp/dot.png" }],
      workspace: "/tmp",
    });
    expect(prompt).toContain("请审查代码，只列出问题、原因和建议，不要改文件。");
    expect(prompt).toContain("图片 dot.png: /tmp/dot.png");
  });
});
