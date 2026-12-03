import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCliLine } from "../src/parseCliStream.js";
import { buildAgentArgs, normalizeModel, wrapPrompt } from "../src/prompt.js";
import { redact } from "../src/redact.js";

describe("命令行输出解析", () => {
  it("只追加带时间戳且没有模型调用号的助手文本", () => {
    const delta = parseCliLine(
      JSON.stringify({
        type: "assistant",
        timestamp_ms: 1,
        message: { content: [{ type: "text", text: "你" }] },
      }),
    );
    assert.deepEqual(delta.events, [{ type: "assistant.delta", text: "你" }]);

    const duplicate = parseCliLine(
      JSON.stringify({
        type: "assistant",
        timestamp_ms: 2,
        model_call_id: "call",
        message: { content: [{ type: "text", text: "你好" }] },
      }),
    );
    assert.deepEqual(duplicate.events, []);
    assert.equal(duplicate.log?.summary, "重复内容已忽略");
  });

  it("从工具完成事件里取出路径", () => {
    const started = parseCliLine(
      JSON.stringify({
        type: "tool_call",
        subtype: "started",
        call_id: "call-1",
        tool_call: { editToolCall: { args: { path: "README.md" } } },
      }),
    );
    assert.equal(started.events[0]?.type, "tool.started");

    const finished = parseCliLine(
      JSON.stringify({
        type: "tool_call",
        subtype: "completed",
        call_id: "call-1",
        tool_call: { deleteToolCall: { args: { path: "old.ts" } } },
      }),
    );
    assert.deepEqual(
      finished.events.map((event) => event.type),
      ["tool.finished", "file.changed"],
    );
    assert.equal(finished.events[1]?.type === "file.changed" && finished.events[1].op, "delete");
  });

  it("记下启动时的会话号", () => {
    const parsed = parseCliLine(
      JSON.stringify({ type: "system", subtype: "init", session_id: "s1", model: "m1" }),
    );
    assert.equal(parsed.cliSessionId, "s1");
    assert.equal(parsed.cliModel, "m1");
    assert.equal(parsed.log?.summary, "已启动");
  });

  it("无法解析的行记为错误", () => {
    const parsed = parseCliLine("not-json");
    assert.equal(parsed.log?.kind, "error");
    assert.deepEqual(parsed.events, []);
  });
});

describe("提示与密钥", () => {
  it("在用户原文前加上中文回复要求", () => {
    const prompt = wrapPrompt("改一下说明");
    assert.equal(prompt.startsWith("请用中文回复。\n\n改一下说明"), true);
    const args = buildAgentArgs(prompt, "demo-model");
    assert.deepEqual(args.slice(0, 6), [
      "-p",
      "--force",
      "--output-format",
      "stream-json",
      "--stream-partial-output",
      "--model",
    ]);
    assert.equal(args.at(-1), prompt);
  });

  it("拒绝看起来像参数的模型名", () => {
    assert.equal(normalizeModel(""), "");
    assert.equal(normalizeModel("gpt-5.4"), "gpt-5.4");
    assert.equal(normalizeModel("--force"), null);
    assert.equal(normalizeModel("bad name"), null);
  });

  it("删掉密钥字段并抹掉原文里的密钥", () => {
    const secret = "cursor_test_secret_value";
    const cleaned = redact(
      { api_key: secret, result: `key is ${secret}`, nested: { token: "x", ok: true } },
      secret,
    );
    assert.equal(JSON.stringify(cleaned).includes(secret), false);
    assert.equal("api_key" in (cleaned as object), false);
    assert.equal("token" in ((cleaned as { nested: object }).nested), false);
    assert.equal((cleaned as { result: string }).result, "key is [已隐藏]");
  });
});
