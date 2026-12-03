#!/usr/bin/env node
const secret = process.env.CURSOR_API_KEY ?? "";
const mode = process.env.FIXTURE_MODE ?? "ok";
const prompt = process.argv.at(-1) ?? "";

function emit(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

if (mode === "hold") {
  process.on("SIGTERM", () => process.exit(0));
  process.on("SIGINT", () => process.exit(0));
  setInterval(() => {}, 1000);
} else if (mode === "leak") {
  emit({
    type: "assistant",
    timestamp_ms: 1,
    message: { role: "assistant", content: [{ type: "text", text: `泄露 ${secret}` }] },
  });
  emit({ type: "result", subtype: "success", result: "done" });
} else if (mode === "rotate" && secret.includes("bad")) {
  process.stderr.write("Error: unauthenticated API key\n");
  process.exit(1);
} else if (mode === "partial") {
  emit({
    type: "assistant",
    timestamp_ms: 1,
    message: { role: "assistant", content: [{ type: "text", text: "已经开始" }] },
  });
  process.stderr.write("Error: unauthenticated API key\n");
  process.exit(1);
} else {
  emit({ type: "system", subtype: "init", session_id: "cli-fixture", model: "fixture" });
  emit({
    type: "assistant",
    timestamp_ms: 1,
    message: { role: "assistant", content: [{ type: "text", text: "已收到：" }] },
  });
  emit({
    type: "assistant",
    timestamp_ms: 2,
    message: { role: "assistant", content: [{ type: "text", text: prompt }] },
  });
  emit({
    type: "assistant",
    timestamp_ms: 3,
    model_call_id: "dup",
    message: { role: "assistant", content: [{ type: "text", text: `已收到：${prompt}` }] },
  });
  emit({
    type: "tool_call",
    subtype: "started",
    call_id: "read-1",
    tool_call: { readToolCall: { args: { path: "README.md" } } },
  });
  emit({
    type: "tool_call",
    subtype: "completed",
    call_id: "read-1",
    tool_call: {
      readToolCall: {
        args: { path: "README.md" },
        result: { success: { content: "hi", totalLines: 1 } },
      },
    },
  });
  emit({
    type: "tool_call",
    subtype: "started",
    call_id: "write-1",
    tool_call: { writeToolCall: { args: { path: "notes.txt" } } },
  });
  emit({
    type: "tool_call",
    subtype: "completed",
    call_id: "write-1",
    tool_call: {
      writeToolCall: {
        args: { path: "notes.txt" },
        result: {
          success: {
            path: "notes.txt",
            linesCreated: 2,
            diffString: "@@ -0,0 +1,2 @@\n+第一行\n+第二行\n",
          },
        },
      },
    },
  });
  emit({
    type: "tool_call",
    subtype: "started",
    call_id: "edit-1",
    tool_call: { editToolCall: { args: { path: "notes.txt" } } },
  });
  emit({
    type: "tool_call",
    subtype: "completed",
    call_id: "edit-1",
    tool_call: {
      editToolCall: {
        args: { path: "notes.txt", old_string: "第一行", new_string: "改过的第一行" },
        result: {
          success: {
            path: "notes.txt",
            diffString: "@@ -1,2 +1,2 @@\n-第一行\n+改过的第一行\n 第二行\n",
          },
        },
      },
    },
  });
  emit({
    type: "tool_call",
    subtype: "started",
    call_id: "delete-1",
    tool_call: { deleteToolCall: { args: { path: "old.txt" } } },
  });
  emit({
    type: "tool_call",
    subtype: "completed",
    call_id: "delete-1",
    tool_call: {
      deleteToolCall: {
        args: { path: "old.txt" },
        result: { success: { path: "old.txt", diffString: "@@ -1 +0,0 @@\n-过期内容\n" } },
      },
    },
  });
  emit({
    type: "assistant",
    timestamp_ms: 4,
    message: { role: "assistant", content: [{ type: "text", text: "。" }] },
  });
  emit({
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: `已收到：${prompt}。` }] },
  });
  emit({
    type: "result",
    subtype: "success",
    duration_ms: 1200,
    result: `已收到：${prompt}。`,
    usage: { inputTokens: 120, outputTokens: 48, cacheReadTokens: 0, cacheWriteTokens: 0 },
  });
}
