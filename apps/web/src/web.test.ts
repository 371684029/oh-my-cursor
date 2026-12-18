import { describe, expect, it } from "vitest";
import type { Block, HealthResponse } from "@oh-my-cursor/protocol";
import { deriveConnectionState } from "./connection";
import { mergeDraftText } from "./draftBridge";
import { renderMarkdown } from "./markdown";
import { parseTerminalFrame } from "./terminalSocket";
import { QUOTA_GUIDE_STEPS, QUOTA_GUIDE_TERMS } from "./quotaGuide";
import { browserLeft, completionNotice, droppedRunningIds, offerSystemNotify, systemNotice } from "./completionNotice";
import { applyPtyInput, ptyPromptReturned, statusBadge } from "./statusCount";
import { statusAfterReplay } from "./replayStatus";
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
    expect(badHtml).not.toContain("onerror=");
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

describe("completionNotice", () => {
  const turn = {
    sessionId: "s1",
    title: "修登录",
    exitCode: 0,
    stopped: false,
    failed: false,
  };

  it("stays quiet while the chat is open and visible", () => {
    expect(completionNotice(turn, true)).toBeNull();
  });

  it("stays quiet when the user stopped the turn", () => {
    expect(completionNotice({ ...turn, stopped: true }, false)).toBeNull();
  });

  it("names a finished turn when the user is elsewhere", () => {
    expect(completionNotice(turn, false)).toEqual({
      sessionId: "s1",
      title: "对话已完成",
      body: "修登录",
      tone: "done",
    });
  });

  it("names a failed turn from a non-zero exit or an error status", () => {
    expect(completionNotice({ ...turn, exitCode: 1 }, false)?.title).toBe("对话未完成");
    expect(completionNotice({ ...turn, failed: true }, false)?.tone).toBe("error");
  });

  it("sends a system notice only after the browser was left and permission is granted", () => {
    expect(browserLeft("hidden", true)).toBe(true);
    expect(browserLeft("visible", false)).toBe(true);
    expect(browserLeft("visible", true)).toBe(false);
    expect(systemNotice(turn, "all", false, "granted")).toBeNull();
    expect(systemNotice(turn, "all", true, "default")).toBeNull();
    expect(systemNotice(turn, "off", true, "granted")).toBeNull();
    expect(systemNotice(turn, "failures", true, "granted")).toBeNull();
    expect(systemNotice({ ...turn, exitCode: 1 }, "failures", true, "granted")).toMatchObject({
      title: "对话未完成",
      requireInteraction: true,
      tag: "s1",
    });
    expect(systemNotice(turn, "all", true, "granted")?.requireInteraction).toBe(false);
  });

  it("offers the permission button once, and only for a notice this level would send", () => {
    expect(offerSystemNotify({ away: true, permission: "default", level: "all", asked: false, failed: false })).toBe(true);
    expect(offerSystemNotify({ away: false, permission: "default", level: "all", asked: false, failed: false })).toBe(false);
    expect(offerSystemNotify({ away: true, permission: "granted", level: "all", asked: false, failed: false })).toBe(false);
    expect(offerSystemNotify({ away: true, permission: "default", level: "off", asked: false, failed: true })).toBe(false);
    expect(offerSystemNotify({ away: true, permission: "default", level: "failures", asked: false, failed: false })).toBe(false);
    expect(offerSystemNotify({ away: true, permission: "default", level: "all", asked: true, failed: false })).toBe(false);
  });

  it("lists only the runs that disappeared from health", () => {
    expect(droppedRunningIds(["a", "b"], ["b", "c"])).toEqual(["a"]);
    expect(droppedRunningIds(["a"], ["a"])).toEqual([]);
  });
});

describe("statusBadge", () => {
  it("hides at zero and caps the sum", () => {
    expect(statusBadge({ running: 0, terminals: 0, drafts: 0 })).toBeNull();
    expect(statusBadge({ running: 2, terminals: 1, drafts: 1 })).toBe("4");
    expect(statusBadge({ running: 8, terminals: 2, drafts: 1 })).toBe("9+");
  });

  it("marks a submitted shell line busy and clears it when the prompt returns", () => {
    expect(applyPtyInput("", "\r", false).busy).toBe(false);
    const started = applyPtyInput("sleep 20", "\r", false);
    expect(started).toMatchObject({ busy: true, started: true, buffer: "" });
    expect(ptyPromptReturned("sleep 20")).toBe(false);
    expect(ptyPromptReturned("oh-my-cursor-ws $ ")).toBe(true);
    expect(applyPtyInput("ls", "\u0003", true)).toMatchObject({ busy: false, buffer: "" });
  });
});

describe("draftBridge", () => {
  it("merges quoted diff text cleanly into empty or existing composer drafts", () => {
    expect(mergeDraftText("", "引用内容")).toBe("引用内容");
    expect(mergeDraftText("先看这里  ", "引用内容")).toBe("先看这里\n\n引用内容");
    expect(mergeDraftText("保持不变", "")).toBe("保持不变");
  });
});
