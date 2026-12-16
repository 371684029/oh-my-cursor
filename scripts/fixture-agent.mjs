#!/usr/bin/env node
import readline from "node:readline";

const secret = process.env.CURSOR_API_KEY ?? "";
const mode = process.env.FIXTURE_MODE ?? "ok";

const pending = new Map();
let nextId = 1;
let sessionId = "";
let cancelHold = null;

function send(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function reply(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function notify(method, params) {
  send({ jsonrpc: "2.0", method, params });
}

function request(method, params) {
  const id = nextId;
  nextId += 1;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    send({ jsonrpc: "2.0", id, method, params });
  });
}

function promptText(params) {
  const blocks = Array.isArray(params?.prompt) ? params.prompt : [];
  return blocks.map((block) => (block?.type === "text" ? block.text : "")).join("");
}

function chunk(text) {
  notify("session/update", {
    sessionId,
    update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
  });
}

function tool(id, name, rawInput, rawOutput) {
  notify("session/update", {
    sessionId,
    update: { sessionUpdate: "tool_call", toolCallId: id, name, title: name, status: "pending", rawInput },
  });
  notify("session/update", {
    sessionId,
    update: { sessionUpdate: "tool_call_update", toolCallId: id, name, status: "completed", rawInput, rawOutput },
  });
}

process.on("SIGTERM", () => process.exit(0));
process.on("SIGINT", () => process.exit(0));

if (mode === "rotate" && secret.includes("bad")) {
  process.stderr.write("Error: unauthenticated API key\n");
  process.exit(1);
}

async function runPrompt(id, params) {
  const prompt = promptText(params);
  if (mode === "hold") {
    await new Promise((resolve) => {
      cancelHold = resolve;
    });
    cancelHold = null;
    reply(id, { stopReason: "cancelled" });
    return;
  }
  if (mode === "delay") {
    await new Promise((resolve) => setTimeout(resolve, 1600));
    chunk("延迟完成");
    reply(id, { stopReason: "end_turn" });
    return;
  }
  if (mode === "leak") {
    chunk(`泄露 ${secret}`);
    reply(id, { stopReason: "end_turn" });
    return;
  }
  if (mode === "partial") {
    chunk("已经开始");
    process.stderr.write("Error: unauthenticated API key\n");
    process.exit(1);
  }
  if (mode === "echo" || mode === "echo-exit") {
    const blocks = Array.isArray(params?.prompt) ? params.prompt : [];
    const text = blocks.map((block) => (block?.type === "text" ? block.text : "")).join("");
    const images = blocks.filter((block) => block?.type === "image").length;
    chunk(text);
    if (images > 0) chunk(`\n图片块 ${images}`);
    reply(id, { stopReason: "end_turn" });
    if (mode === "echo-exit") setTimeout(() => process.exit(0), 50);
    return;
  }
  if (mode === "permissions") {
    const first = await request("session/request_permission", {
      sessionId,
      toolCall: { toolCallId: "perm-1", title: "write" },
      options: [
        { optionId: "allow", name: "允许", kind: "allow_always" },
        { optionId: "reject", name: "拒绝", kind: "reject_once" },
      ],
    });
    const second = await request("session/request_permission", {
      sessionId,
      toolCall: { toolCallId: "perm-2", title: "write-again" },
      options: [{ optionId: "allow-only", name: "允许一次", kind: "allow_once" }],
    });
    chunk(`first:${first?.outcome?.outcome}:${first?.outcome?.optionId ?? ""}`);
    chunk(`second:${second?.outcome?.outcome}:${second?.outcome?.optionId ?? ""}`);
    reply(id, { stopReason: "end_turn" });
    return;
  }
  if (mode === "updates") {
    notify("session/update", {
      sessionId,
      update: { sessionUpdate: "usage_update", used: 1200, size: 8000 },
    });
    notify("session/update", {
      sessionId,
      update: { sessionUpdate: "plan_update", plan: { type: "markdown", planId: "p1", content: "先改登录" } },
    });
    notify("session/update", {
      sessionId,
      update: { sessionUpdate: "notice", severity: "warning", title: "上下文快满了", description: "可以新开对话" },
    });
    chunk("完成");
    reply(id, { stopReason: "end_turn" });
    return;
  }
  if (mode === "acp-files") {
    chunk("已收到：");
    chunk(prompt);
    notify("session/update", {
      sessionId,
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "diff-1",
        name: "apply_patch",
        title: "修改 src/app.ts",
        kind: "edit",
        status: "completed",
        locations: [{ path: "src/other.ts" }],
        content: [{ type: "diff", path: "src/app.ts", oldText: "旧", newText: "新" }],
      },
    });
    notify("session/update", {
      sessionId,
      update: {
        sessionUpdate: "tool_call_update",
        toolCallId: "diff-1",
        status: "completed",
        locations: [{ path: "src/other.ts" }],
      },
    });
    tool("str-1", "StrReplace", { path: "notes.txt", old_string: "第一行", new_string: "改过的第一行" }, {});
    notify("session/update", {
      sessionId,
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "path-1",
        name: "customEdit",
        title: "改 README",
        kind: "edit",
        status: "completed",
        locations: [{ path: "README.md" }],
      },
    });
    notify("session/update", {
      sessionId,
      update: {
        sessionUpdate: "tool_call",
        toolCallId: "read-1",
        name: "read",
        title: "读文件",
        kind: "read",
        status: "completed",
        locations: [{ path: "secret.txt" }],
      },
    });
    chunk("。");
    reply(id, { stopReason: "end_turn" });
    return;
  }
  chunk("已收到：");
  chunk(prompt);
  const permission = await request("session/request_permission", {
    sessionId,
    toolCall: { toolCallId: "perm-1", title: "run" },
    options: [
      { optionId: "once", name: "允许一次", kind: "allow_once" },
      { optionId: "always", name: "始终允许", kind: "allow_always" },
    ],
  });
  if (permission?.outcome?.optionId !== "always") {
    reply(id, { stopReason: "refusal" });
    return;
  }
  tool("read-1", "readToolCall", { path: "README.md" }, { success: { content: "hi", totalLines: 1 } });
  tool("write-1", "writeToolCall", { path: "notes.txt" }, {
    success: { path: "notes.txt", linesCreated: 2, diffString: "@@ -0,0 +1,2 @@\n+第一行\n+第二行\n" },
  });
  tool("edit-1", "editToolCall", { path: "notes.txt", old_string: "第一行", new_string: "改过的第一行" }, {
    success: { path: "notes.txt", diffString: "@@ -1,2 +1,2 @@\n-第一行\n+改过的第一行\n 第二行\n" },
  });
  tool("delete-1", "deleteToolCall", { path: "old.txt" }, {
    success: { path: "old.txt", diffString: "@@ -1 +0,0 @@\n-过期内容\n" },
  });
  chunk("。");
  reply(id, {
    stopReason: "end_turn",
    _meta: { usage: { inputTokens: 120, outputTokens: 48, cacheReadTokens: 0, cacheWriteTokens: 0 } },
  });
}

async function handle(message) {
  if (message.method === "initialize") {
    const authMethods = process.env.FIXTURE_AUTH === "grok" ? [{ id: "cached_token", name: "cached", description: null }] : [];
    reply(message.id, { protocolVersion: 1, authMethods, agentCapabilities: {} });
    return;
  }
  if (message.method === "authenticate") {
    reply(message.id, {});
    return;
  }
  if (message.method === "session/new") {
    sessionId = "acp-fixture";
    reply(message.id, {
      sessionId,
      modes: {
        currentModeId: "agent",
        availableModes: [
          { id: "agent", name: "Agent" },
          { id: "plan", name: "Plan" },
          { id: "ask", name: "Ask" },
        ],
      },
    });
    return;
  }
  if (message.method === "session/set_mode") {
    reply(message.id, {});
    return;
  }
  if (message.method === "session/cancel") {
    cancelHold?.();
    if (message.id !== undefined) reply(message.id, {});
    return;
  }
  if (message.method === "session/prompt") {
    await runPrompt(message.id, message.params);
  }
}

const lines = readline.createInterface({ input: process.stdin });
lines.on("line", (line) => {
  if (!line.trim()) return;
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    return;
  }
  if (message.id !== undefined && message.method === undefined) {
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(message.error);
    else waiter.resolve(message.result ?? {});
    return;
  }
  void handle(message);
});
