import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import type { ServerMessage, SessionState } from "@oh-my-cursor/protocol";
import { startServer } from "../src/createServer.js";

const fakeAgent = fileURLToPath(new URL("../fixtures/fake-agent.mjs", import.meta.url));
const secret = "cursor_test_secret_value";

type Running = Awaited<ReturnType<typeof startServer>>;

async function boot(env: NodeJS.ProcessEnv) {
  const home = await mkdtemp(path.join(tmpdir(), "ohmc-home-"));
  const workspace = await mkdtemp(path.join(tmpdir(), "ohmc-work-"));
  const argvOut = path.join(home, "argv.json");
  const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env, OHMC_ARGV_OUT: argvOut, FAKE_AGENT_DELAY: "0" };
  const server = await startServer({
    host: "127.0.0.1",
    port: 0,
    home,
    env: childEnv,
  });
  return { server, home, workspace, argvOut, env: childEnv };
}

async function waitFor(
  read: () => Promise<SessionState>,
  pred: (session: SessionState) => boolean,
  timeoutMs = 5000,
) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const session = await read();
    if (pred(session)) return session;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error("等待会话状态超时");
}

describe("网关", () => {
  const opened: Running[] = [];
  const dirs: string[] = [];

  afterEach(async () => {
    while (opened.length) {
      const server = opened.pop();
      if (server) await server.close();
    }
    while (dirs.length) {
      const dir = dirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  it("健康检查能看到密钥和仿真命令行", async () => {
    const ctx = await boot({ CURSOR_API_KEY: secret, CURSOR_CLI_BIN: fakeAgent });
    opened.push(ctx.server);
    dirs.push(ctx.home, ctx.workspace);
    const health = await request(ctx.server.url, "/api/health");
    assert.equal(health.body.keyConfigured, true);
    assert.equal(health.body.cliOk, true);
    assert.match(String(health.body.cliVersion), /fake-agent/);
    assert.equal(health.body.workspaceOk, false);
  });

  it("拒绝相对路径和不存在的仓库", async () => {
    const ctx = await boot({ CURSOR_API_KEY: secret, CURSOR_CLI_BIN: fakeAgent });
    opened.push(ctx.server);
    dirs.push(ctx.home, ctx.workspace);
    const relative = await request(ctx.server.url, "/api/config", {
      method: "PUT",
      body: { workspaceRoot: "relative/path" },
    });
    assert.equal(relative.status, 400);
    assert.equal(relative.body.message, "仓库路径无效");

    const missing = await request(ctx.server.url, "/api/config", {
      method: "PUT",
      body: { workspaceRoot: path.join(ctx.home, "missing") },
    });
    assert.equal(missing.status, 400);

    const file = path.join(ctx.workspace, "file.txt");
    await writeFile(file, "x");
    const notDir = await request(ctx.server.url, "/api/config", {
      method: "PUT",
      body: { workspaceRoot: file },
    });
    assert.equal(notDir.status, 400);
  });

  it("跑完一条提示，流式正文、工具和日志里都没有密钥", async () => {
    const ctx = await boot({ CURSOR_API_KEY: secret, CURSOR_CLI_BIN: fakeAgent });
    opened.push(ctx.server);
    dirs.push(ctx.home, ctx.workspace);
    await request(ctx.server.url, "/api/config", {
      method: "PUT",
      body: { workspaceRoot: ctx.workspace, model: "demo-model" },
    });
    const created = await request(ctx.server.url, "/api/sessions", { method: "POST" });
    const sessionId = created.body.id as string;
    const events = await collect(ctx.server.url, sessionId, async () => {
      const posted = await request(ctx.server.url, `/api/sessions/${sessionId}/messages`, {
        method: "POST",
        body: { text: "__LEAK__ 请改说明" },
      });
      assert.equal(posted.status, 202);
    });
    assert.equal(events.some((event) => event.type === "assistant.delta"), true);
    assert.equal(events.some((event) => event.type === "session.finished"), true);
    const done = await waitFor(
      async () => (await request(ctx.server.url, `/api/sessions/${sessionId}`)).body as SessionState,
      (session) => session.status === "finished",
    );
    const assistant = done.blocks.filter((block) => block.kind === "assistant").map((block) => block.text).join("");
    assert.equal(assistant, "**你好**\n\n这是回复。");
    assert.equal(done.blocks.some((block) => block.kind === "tool" && block.name === "edit"), true);
    assert.equal(done.blocks.some((block) => block.kind === "file" && block.path === "README.md"), true);
    assert.equal(done.cliSessionId, "cli-session-1");

    const argv = JSON.parse(await readFile(ctx.argvOut, "utf8")) as string[];
    assert.equal(argv.includes("--force"), true);
    assert.equal(argv.includes("stream-json"), true);
    assert.equal(argv.includes("--model"), true);
    assert.equal(argv.at(-1)?.startsWith("请用中文回复。\n\n__LEAK__ 请改说明"), true);

    const rawLog = await readFile(path.join(ctx.home, "logs", `${sessionId}.jsonl`), "utf8");
    assert.equal(rawLog.includes(secret), false);
    assert.equal(rawLog.includes("[已隐藏]"), true);
    const again = await request(ctx.server.url, `/api/sessions/${sessionId}/messages`, {
      method: "POST",
      body: { text: "第二句" },
    });
    assert.equal(again.status, 409);
    assert.equal(again.body.message, "这一版每次只发一条。下一句请点新对话。");
  });

  it("没有密钥时不能启动", async () => {
    const ctx = await boot({ CURSOR_CLI_BIN: fakeAgent, CURSOR_API_KEY: "" });
    opened.push(ctx.server);
    dirs.push(ctx.home, ctx.workspace);
    await request(ctx.server.url, "/api/config", {
      method: "PUT",
      body: { workspaceRoot: ctx.workspace },
    });
    const created = await request(ctx.server.url, "/api/sessions", { method: "POST" });
    const posted = await request(ctx.server.url, `/api/sessions/${created.body.id}/messages`, {
      method: "POST",
      body: { text: "你好" },
    });
    assert.equal(posted.status, 400);
    assert.equal(posted.body.message, "未配置密钥");
  });

  it("同时只跑一个进程，停止后锁会放开", async () => {
    const ctx = await boot({ CURSOR_API_KEY: secret, CURSOR_CLI_BIN: fakeAgent });
    opened.push(ctx.server);
    dirs.push(ctx.home, ctx.workspace);
    await request(ctx.server.url, "/api/config", {
      method: "PUT",
      body: { workspaceRoot: ctx.workspace },
    });
    const first = await request(ctx.server.url, "/api/sessions", { method: "POST" });
    const second = await request(ctx.server.url, "/api/sessions", { method: "POST" });
    const running = await request(ctx.server.url, `/api/sessions/${first.body.id}/messages`, {
      method: "POST",
      body: { text: "__SLEEP__" },
    });
    assert.equal(running.status, 202);
    await waitFor(
      async () => (await request(ctx.server.url, `/api/sessions/${first.body.id}`)).body as SessionState,
      (session) => session.status === "running",
    );
    const blocked = await request(ctx.server.url, `/api/sessions/${second.body.id}/messages`, {
      method: "POST",
      body: { text: "另一条" },
    });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.message, "已有任务在运行");
    const stopped = await request(ctx.server.url, `/api/sessions/${first.body.id}/stop`, { method: "POST" });
    assert.equal(stopped.status, 200);
    const done = await waitFor(
      async () => (await request(ctx.server.url, `/api/sessions/${first.body.id}`)).body as SessionState,
      (session) => session.status === "stopped",
    );
    assert.equal(done.status, "stopped");
    const health = await request(ctx.server.url, "/api/health");
    assert.equal(health.body.busy, false);
    assert.equal(existsSync(path.join(ctx.home, "agent.pid")), false);
  });

  it("忽略 SIGTERM 的进程会在 3 秒后被结束", async () => {
    const ctx = await boot({ CURSOR_API_KEY: secret, CURSOR_CLI_BIN: fakeAgent });
    opened.push(ctx.server);
    dirs.push(ctx.home, ctx.workspace);
    await request(ctx.server.url, "/api/config", {
      method: "PUT",
      body: { workspaceRoot: ctx.workspace },
    });
    const created = await request(ctx.server.url, "/api/sessions", { method: "POST" });
    const ready = path.join(ctx.home, "ready");
    ctx.env.OHMC_READY = ready;
    const running = await request(ctx.server.url, `/api/sessions/${created.body.id}/messages`, {
      method: "POST",
      body: { text: "__STUBBORN__" },
    });
    assert.equal(running.status, 202);
    const readyStarted = Date.now();
    while (!existsSync(ready)) {
      if (Date.now() - readyStarted > 5000) throw new Error("等待进程就绪超时");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    const started = Date.now();
    const stopped = await request(ctx.server.url, `/api/sessions/${created.body.id}/stop`, { method: "POST" });
    assert.equal(stopped.body.stopped, true);
    const done = await waitFor(
      async () => (await request(ctx.server.url, `/api/sessions/${created.body.id}`)).body as SessionState,
      (session) => session.status === "stopped",
      8000,
    );
    assert.equal(done.status, "stopped");
    assert.ok(Date.now() - started >= 2500);
    const health = await request(ctx.server.url, "/api/health");
    assert.equal(health.body.busy, false);
  });

  it("另一个网关会尊重还活着的进程号", async () => {
    const ctx = await boot({ CURSOR_API_KEY: secret, CURSOR_CLI_BIN: fakeAgent });
    opened.push(ctx.server);
    dirs.push(ctx.home, ctx.workspace);
    await request(ctx.server.url, "/api/config", {
      method: "PUT",
      body: { workspaceRoot: ctx.workspace },
    });
    const first = await request(ctx.server.url, "/api/sessions", { method: "POST" });
    await request(ctx.server.url, `/api/sessions/${first.body.id}/messages`, {
      method: "POST",
      body: { text: "__SLEEP__" },
    });
    await waitFor(
      async () => (await request(ctx.server.url, `/api/sessions/${first.body.id}`)).body as SessionState,
      (session) => session.status === "running",
    );
    const lock = JSON.parse(await readFile(path.join(ctx.home, "agent.pid"), "utf8")) as { pid: number };
    const other = await startServer({ host: "127.0.0.1", port: 0, home: ctx.home, env: ctx.env });
    opened.push(other);
    const busy = await request(other.url, "/api/health");
    assert.equal(busy.body.busy, true);
    const second = await request(other.url, "/api/sessions", { method: "POST" });
    const blocked = await request(other.url, `/api/sessions/${second.body.id}/messages`, {
      method: "POST",
      body: { text: "另一条" },
    });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.message, "已有任务在运行");
    process.kill(lock.pid, "SIGKILL");
    await waitFor(
      async () => (await request(ctx.server.url, `/api/sessions/${first.body.id}`)).body as SessionState,
      (session) => session.status !== "running",
    );
    const free = await request(other.url, "/api/health");
    assert.equal(free.body.busy, false);
  });

  it("命令行失败时返回中文错误", async () => {
    const ctx = await boot({ CURSOR_API_KEY: secret, CURSOR_CLI_BIN: fakeAgent });
    opened.push(ctx.server);
    dirs.push(ctx.home, ctx.workspace);
    await request(ctx.server.url, "/api/config", {
      method: "PUT",
      body: { workspaceRoot: ctx.workspace },
    });
    const created = await request(ctx.server.url, "/api/sessions", { method: "POST" });
    await request(ctx.server.url, `/api/sessions/${created.body.id}/messages`, {
      method: "POST",
      body: { text: "__FAIL__" },
    });
    const done = await waitFor(
      async () => (await request(ctx.server.url, `/api/sessions/${created.body.id}`)).body as SessionState,
      (session) => session.status === "error",
    );
    assert.equal(done.blocks.some((block) => block.kind === "error" && block.text === "启动失败"), true);
    const logs = await request(ctx.server.url, `/api/logs/${created.body.id}?kind=error`);
    assert.equal(logs.status, 200);
    assert.equal(Array.isArray(logs.body) && logs.body.length > 0, true);
  });
});

async function request(base: string, pathname: string, init?: { method?: string; body?: unknown }) {
  const response = await fetch(`${base}${pathname}`, {
    method: init?.method ?? "GET",
    headers: init?.body ? { "content-type": "application/json" } : undefined,
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  const body = (await response.json()) as Record<string, any>;
  return { status: response.status, body };
}

async function collect(base: string, sessionId: string, run: () => Promise<void>) {
  const events: ServerMessage[] = [];
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?sessionId=${sessionId}`);
  await new Promise<void>((resolve, reject) => {
    ws.on("open", () => resolve());
    ws.on("error", reject);
  });
  ws.on("message", (data) => {
    events.push(JSON.parse(data.toString()) as ServerMessage);
  });
  await run();
  const started = Date.now();
  while (Date.now() - started < 5000) {
    if (events.some((event) => event.type === "session.finished")) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  ws.close();
  return events;
}
