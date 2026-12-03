#!/usr/bin/env node
import fs from "node:fs";

const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("fake-agent 0.1.0\n");
  process.exit(0);
}

if (process.env.OHMC_ARGV_OUT) {
  fs.writeFileSync(process.env.OHMC_ARGV_OUT, JSON.stringify(args));
}

const prompt = args[args.length - 1] ?? "";
const delay = Number(process.env.FAKE_AGENT_DELAY ?? "0");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (prompt.includes("__SLEEP__")) {
  process.on("SIGTERM", () => process.exit(0));
  await sleep(30_000);
  process.exit(0);
}

if (prompt.includes("__STUBBORN__")) {
  process.on("SIGTERM", () => {});
  if (process.env.OHMC_READY) fs.writeFileSync(process.env.OHMC_READY, "ready");
  await sleep(30_000);
  process.exit(0);
}

if (prompt.includes("__SCROLL__")) {
  for (let index = 1; index <= 40; index += 1) {
    if (delay > 0) await sleep(delay);
    process.stdout.write(
      `${JSON.stringify({
        type: "assistant",
        timestamp_ms: index,
        message: { role: "assistant", content: [{ type: "text", text: `第${index}行\n` }] },
      })}\n`,
    );
  }
  process.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", result: "done" })}\n`);
  process.exit(0);
}

if (prompt.includes("__FAIL__")) {
  process.stderr.write("boom\n");
  process.exit(2);
}

const secret = process.env.CURSOR_API_KEY ?? "";
const lines = [
  {
    type: "system",
    subtype: "init",
    session_id: "cli-session-1",
    model: "fake-model",
    cwd: process.cwd(),
  },
  {
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: "**" }] },
    timestamp_ms: 1,
  },
  {
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: "你好" }] },
    timestamp_ms: 2,
  },
  {
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: "**" }] },
    timestamp_ms: 3,
  },
  {
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: "**你好**" }] },
    model_call_id: "duplicate",
  },
  {
    type: "tool_call",
    subtype: "started",
    call_id: "call-1",
    tool_call: { editToolCall: { args: { path: "README.md" } } },
  },
  {
    type: "tool_call",
    subtype: "completed",
    call_id: "call-1",
    tool_call: {
      editToolCall: {
        args: { path: "README.md" },
        result: { success: true },
      },
    },
  },
  {
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text: "\n\n这是回复。" }] },
    timestamp_ms: 4,
  },
  {
    type: "result",
    subtype: prompt.includes("__LEAK__") ? "success" : "success",
    result: prompt.includes("__LEAK__") ? `key is ${secret}` : "done",
    api_key: prompt.includes("__LEAK__") ? secret : undefined,
  },
];

for (const line of lines) {
  if (delay > 0) await sleep(delay);
  process.stdout.write(`${JSON.stringify(line)}\n`);
}
