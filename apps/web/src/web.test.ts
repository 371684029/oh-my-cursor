// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { Block, HealthResponse } from "@oh-my-cursor/protocol";
import { deriveConnectionState } from "./connection";
import { mergeDraftText } from "./draftBridge";
import { renderMarkdown } from "./markdown";
import { parseTerminalFrame } from "./terminalSocket";
import { QUOTA_GUIDE_STEPS, QUOTA_GUIDE_TERMS } from "./quotaGuide";
import { statusAfterReplay } from "./replayStatus";
import { appendEventBlock } from "./sessionBlocks";
import { transcriptFromBlocks } from "./transcript";

const baseHealth: HealthResponse = {
  ok: true,
  keyConfigured: true,
  keyCount: 1,
  providerConfigured: false,
  cliAvailable: true,
  workspaceValid: true,
  busy: false,
  runningSessionIds: [],
  message: "已连接",
};

describe("deriveConnectionState", () => {
  it("handles disconnected state", () => {
    expect(deriveConnectionState(null)).toMatchObject({ label: "未连接", live: false });
  });

  it("shows live connected when only third-party provider is configured", () => {
    const state = deriveConnectionState({
      ...baseHealth,
      ok: true,
      keyConfigured: false,
      keyCount: 0,
      providerConfigured: true,
      message: "已连接（第三方推理）",
    });
    expect(state.live).toBe(true);
    expect(state.label).toBe("已连接");
    expect(state.title).toContain("第三方推理");
  });

  it("surfaces invalid workspace or missing CLI even when key is present", () => {
    const badWorkspace = deriveConnectionState({
      ...baseHealth,
      ok: false,
      workspaceValid: false,
      message: "仓库路径无效",
    });
    expect(badWorkspace).toEqual({ label: "仓库路径无效", live: false, title: "仓库路径无效" });

    const badCli = deriveConnectionState({
      ...baseHealth,
      ok: false,
      cliAvailable: false,
      message: "命令行不可用",
    });
    expect(badCli).toEqual({ label: "命令行不可用", live: false, title: "命令行不可用" });
  });

  it("shows busy message while keeping live dot active", () => {
    const busy = deriveConnectionState({
      ...baseHealth,
      busy: true,
      runningSessionIds: ["s1", "s2"],
      message: "2 个会话正在运行",
    });
    expect(busy.live).toBe(true);
    expect(busy.label).toBe("2 个会话正在运行");
  });
});

describe("renderMarkdown", () => {
  it("renders safe links and blocks javascript/data schemes", () => {
    const safe = renderMarkdown("[官网](https://example.com)");
    expect(safe).toContain('href="https://example.com"');

    const badJs = renderMarkdown("[click](javascript:alert(1))");
    expect(badJs).not.toContain("<a");
    expect(badJs).not.toContain("href=");

    const badData = renderMarkdown("[click](data:text/html,boom)");
    expect(badData).not.toContain("<a");
    expect(badData).not.toContain("href=");

    const badHtml = renderMarkdown("<script>alert(1)</script><img src=x onerror=alert(1)>");
    expect(badHtml).not.toContain("<script");
    expect(badHtml).not.toContain("<img");
    const host = document.createElement("div");
    host.innerHTML = badHtml;
    expect(host.querySelector("script, img")).toBeNull();
  });

  it("renders fenced code blocks with language header, copy button, and escaped code", () => {
    const html = renderMarkdown("```ts\nconst x = '<tag>';\n```");
    expect(html).toContain('class="code-block"');
    expect(html).toContain('<span class="code-lang">ts</span>');
    expect(html).toContain('data-copy-code="1"');
    expect(html).toContain("&lt;tag&gt;");
    expect(html).not.toContain("<tag>");

    const plain = renderMarkdown("```\nhello\n```");
    expect(plain).toContain('<span class="code-lang">text</span>');
  });
});

describe("transcriptFromBlocks", () => {
  it("formats user and assistant replies cleanly", () => {
    const blocks: Block[] = [
      { kind: "user", text: "你好" },
      { kind: "event", event: { type: "assistant.delta", text: "世界" } },
    ];
    expect(transcriptFromBlocks(blocks)).toBe("【用户】\n你好\n\n【助手】\n世界");
  });
});

describe("parseTerminalFrame", () => {
  it("accepts a terminal frame and rejects junk", () => {
    expect(parseTerminalFrame('{"type":"chunk","data":"hi"}')).toEqual({ type: "chunk", data: "hi" });
    expect(parseTerminalFrame("not-json")).toBeNull();
    expect(parseTerminalFrame("[]")).toBeNull();
  });
});

describe("statusAfterReplay", () => {
  const finished = { kind: "event" as const, event: { type: "session.finished" as const, exitCode: 0 } };
  const user = { kind: "user" as const, text: "第二轮" };

  it("keeps a later turn running when the gateway says it is running", () => {
    expect(statusAfterReplay([finished, user], "running")).toBe("running");
  });

  it("treats a user message after an older finish as still running", () => {
    expect(statusAfterReplay([finished, user])).toBe("running");
    expect(statusAfterReplay([user, finished])).toBe("done");
  });
});

describe("quota guide", () => {
  it("lists the five install steps and the two plugin commands", () => {
    expect(QUOTA_GUIDE_STEPS.map((step) => step.title)).toEqual([
      "安装并打开 DSH",
      "安装插件 Jet Hub",
      "在 Jet Hub 里登录平台",
      "对一下数据目录",
      "回到本页再领取",
    ]);
    expect(QUOTA_GUIDE_STEPS[1]?.commands?.map((command) => command.text)).toEqual([
      "dsh plugin add dsh-providers-hub",
      "dsh plugin --profile web add dsh-providers-hub",
    ]);
    const text = JSON.stringify({ steps: QUOTA_GUIDE_STEPS, terms: QUOTA_GUIDE_TERMS });
    expect(text).toContain("127.0.0.1:8123");
    expect(text).toContain("8326");
    expect(text).toContain("未接入");
    expect(text).toContain("连不上本机 DSH");
    expect(text).toContain("交给插件");
  });
});

describe("draftBridge", () => {
  it("merges quoted diff text cleanly into empty or existing composer drafts", () => {
    expect(mergeDraftText("", "引用内容")).toBe("引用内容");
    expect(mergeDraftText("先看这里  ", "引用内容")).toBe("先看这里\n\n引用内容");
    expect(mergeDraftText("保持不变", "")).toBe("保持不变");
  });
});

describe("appendEventBlock", () => {
  it("coalesces consecutive assistant.delta events and splits around other events", () => {
    let blocks: Block[] = [{ kind: "user", text: "你好" }];
    blocks = appendEventBlock(blocks, { type: "assistant.delta", text: "第" });
    blocks = appendEventBlock(blocks, { type: "assistant.delta", text: "一段" });
    expect(blocks).toHaveLength(2);
    expect(blocks[1]).toEqual({ kind: "event", event: { type: "assistant.delta", text: "第一段" } });

    const beforeEmpty = blocks;
    blocks = appendEventBlock(blocks, { type: "assistant.delta", text: "" });
    expect(blocks).toBe(beforeEmpty);

    blocks = appendEventBlock(blocks, { type: "notice", severity: "info", title: "提示" });
    blocks = appendEventBlock(blocks, { type: "assistant.delta", text: "第二段" });
    expect(blocks).toHaveLength(4);
    expect(blocks[3]).toEqual({ kind: "event", event: { type: "assistant.delta", text: "第二段" } });
  });
});
