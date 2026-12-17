import { describe, expect, it } from "vitest";
import { feishuHook, feishuText, shouldSendNotice } from "./notify.js";

const done = { stopped: false, failed: false, exitCode: 0 };
const failed = { stopped: false, failed: true, exitCode: 1 };

describe("shouldSendNotice", () => {
  it("sends success and failure by default and skips a stop", () => {
    expect(shouldSendNotice("all", done)).toBe(true);
    expect(shouldSendNotice("all", failed)).toBe(true);
    expect(shouldSendNotice("all", { ...done, stopped: true })).toBe(false);
  });

  it("sends only failures when asked", () => {
    expect(shouldSendNotice("failures", done)).toBe(false);
    expect(shouldSendNotice("failures", failed)).toBe(true);
    expect(shouldSendNotice("off", failed)).toBe(false);
  });
});

describe("feishuHook", () => {
  it("keeps a Feishu custom-bot hook and drops the query", () => {
    expect(feishuHook("https://open.feishu.cn/open-apis/bot/v2/hook/abc?x=1")).toBe(
      "https://open.feishu.cn/open-apis/bot/v2/hook/abc",
    );
    expect(feishuHook("https://open.larksuite.com/open-apis/bot/v2/hook/abc")).toBe(
      "https://open.larksuite.com/open-apis/bot/v2/hook/abc",
    );
  });

  it("rejects other hosts and incomplete paths", () => {
    expect(feishuHook("https://evil.example/open-apis/bot/v2/hook/abc")).toBeNull();
    expect(feishuHook("http://open.feishu.cn/open-apis/bot/v2/hook/abc")).toBeNull();
    expect(feishuHook("https://open.feishu.cn/other")).toBeNull();
  });
});

describe("feishuText", () => {
  it("names the result, the session, and the local origin", () => {
    expect(feishuText({ title: "修登录", turn: done, origin: "http://127.0.0.1:8787/" })).toBe(
      "对话已完成\n修登录\nhttp://127.0.0.1:8787/",
    );
    expect(feishuText({ title: "  ", turn: failed, origin: "http://127.0.0.1:8787/" })).toContain("对话未完成");
  });
});
