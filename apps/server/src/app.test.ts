import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import type { ChildProcess } from "node:child_process";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { blocksToView, type HealthResponse, type SessionResponse } from "@oh-my-cursor/protocol";
import { createApp, type RunningApp } from "./app.js";

const fixture = fileURLToPath(new URL("../../../scripts/fixture-agent.mjs", import.meta.url));
const secret = "cursor_test_key_super_secret_value";

let home = "";
let workspace = "";
let running: RunningApp | null = null;
const previous = {
  key: process.env.CURSOR_API_KEY,
  keys: process.env.CURSOR_API_KEYS,
  bin: process.env.CURSOR_CLI_BIN,
  mode: process.env.FIXTURE_MODE,
  grokConfig: process.env.OH_MY_CURSOR_GROK_CONFIG,
};

function restoreEnv(): void {
  if (previous.key === undefined) delete process.env.CURSOR_API_KEY;
  else process.env.CURSOR_API_KEY = previous.key;
  if (previous.keys === undefined) delete process.env.CURSOR_API_KEYS;
  else process.env.CURSOR_API_KEYS = previous.keys;
  if (previous.bin === undefined) delete process.env.CURSOR_CLI_BIN;
  else process.env.CURSOR_CLI_BIN = previous.bin;
  if (previous.mode === undefined) delete process.env.FIXTURE_MODE;
  else process.env.FIXTURE_MODE = previous.mode;
  if (previous.grokConfig === undefined) delete process.env.OH_MY_CURSOR_GROK_CONFIG;
  else process.env.OH_MY_CURSOR_GROK_CONFIG = previous.grokConfig;
}

async function listen(app: RunningApp): Promise<number> {
  await new Promise<void>((resolve) => {
    app.server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = app.server.address() as AddressInfo;
  return address.port;
}

async function boot(): Promise<number> {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "omc-home-"));
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), "omc-repo-"));
  process.env.OH_MY_CURSOR_GROK_CONFIG = path.join(home, "grok-config.toml");
  const bin = (process.env.CURSOR_CLI_BIN ?? "").trim();
  if (bin) {
    fs.writeFileSync(
      path.join(home, "config.json"),
      `${JSON.stringify({ workspaceRoot: "", agentId: "grok", cursorBin: bin, model: "", approval: "force" }, null, 2)}\n`,
    );
  }
  running = createApp({ home });
  return listen(running);
}

afterEach(async () => {
  await running?.close();
  running = null;
  restoreEnv();
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(workspace, { recursive: true, force: true });
});

describe("gateway", () => {
  it("lists sessions newest first without message bodies", async () => {
    process.env.CURSOR_API_KEY = secret;
    const port = await boot();
    const first = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as { id: string };
    await new Promise((resolve) => setTimeout(resolve, 15));
    const second = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as { id: string };
    const listed = (await fetch(`http://127.0.0.1:${port}/api/sessions`).then((res) => res.json())) as Array<
      Record<string, unknown>
    >;
    expect(listed.map((item) => item.id)).toEqual([second.id, first.id]);
    expect(listed.every((item) => !("blocks" in item))).toBe(true);
    expect(JSON.stringify(listed)).not.toContain(secret);
  });

  it("reports a missing key in Chinese", async () => {
    delete process.env.CURSOR_API_KEY;
    delete process.env.CURSOR_API_KEYS;
    const port = await boot();
    const health = await fetch(`http://127.0.0.1:${port}/api/health`).then((res) => res.json());
    expect(health).toMatchObject({
      keyConfigured: false,
      keyCount: 0,
      providerConfigured: false,
      message: "未配置密钥或第三方推理",
      ok: false,
    });
  });

  it("rejects a workspace that is not an existing absolute directory", async () => {
    delete process.env.CURSOR_API_KEY;
    delete process.env.CURSOR_API_KEYS;
    const port = await boot();
    const relative = await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: "relative/path" }),
    });
    expect(relative.status).toBe(400);
    expect(await relative.json()).toEqual({ message: "仓库路径无效" });

    const saved = await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace, model: "composer-test" }),
    });
    expect(saved.status).toBe(200);
    const config = await fetch(`http://127.0.0.1:${port}/api/config`).then((res) => res.json());
    expect(config).toEqual({
      workspaceRoot: workspace,
      agentId: "grok",
      cursorBin: "",
      model: "",
      approval: "force",
      keys: [],
    });
    expect(JSON.stringify(config)).not.toContain("CURSOR_API_KEY");
  });

  it("replays the live session status when an older turn already finished", async () => {
    const port = await boot();
    const id = "11111111-1111-4111-8111-111111111111";
    const now = new Date().toISOString();
    fs.mkdirSync(path.join(home, "sessions"), { recursive: true });
    fs.writeFileSync(
      path.join(home, "sessions", `${id}.json`),
      JSON.stringify({
        id,
        title: "未命名",
        cwd: "",
        createdAt: now,
        updatedAt: now,
        status: "running",
        blocks: [
          { kind: "event", event: { type: "session.finished", exitCode: 0 } },
          { kind: "user", text: "第二轮" },
        ],
      }),
    );
    const frame = await new Promise<{ type: string; status?: string }>((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?sessionId=${id}`);
      const timer = setTimeout(() => {
        socket.close();
        reject(new Error("replay timed out"));
      }, 3000);
      socket.on("message", (data) => {
        clearTimeout(timer);
        resolve(JSON.parse(String(data)) as { type: string; status?: string });
        socket.close();
      });
      socket.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    expect(frame).toMatchObject({ type: "replay", status: "running" });
  });

  it("refuses a prompt when the key is missing", async () => {
    delete process.env.CURSOR_API_KEY;
    const port = await boot();
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) => res.json())) as {
      id: string;
    };
    const response = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "你好" }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ message: "未配置密钥或第三方推理" });
  });

  it("streams a fixture reply without putting the key on the command line", async () => {
    process.env.CURSOR_API_KEY = secret;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "ok";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace, model: "composer-test" }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?sessionId=${created.id}`);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });
    const frames: Array<{ type: string; event?: { type: string } }> = [];
    const done = new Promise<void>((resolve) => {
      socket.on("message", (data) => {
        const frame = JSON.parse(String(data)) as { type: string; event?: { type: string } };
        frames.push(frame);
        if (frame.type === "event" && frame.event?.type === "session.finished") resolve();
      });
    });
    const posted = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "你好" }),
    });
    expect(posted.status).toBe(200);
    await done;
    socket.close();

    const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
      res.json(),
    )) as SessionResponse;
    const view = blocksToView(session.blocks);
    expect(view.find((item) => item.role === "assistant")?.text).toBe("已收到：你好。");
    expect(JSON.stringify(session)).not.toContain("始终允许");
    expect(JSON.stringify(session)).not.toContain("允许一次");
    expect(view.find((item) => item.role === "assistant")?.tools.map((tool) => tool.name)).toEqual([
      "读取文件",
      "写入文件",
      "编辑文件",
      "删除文件",
    ]);
    const files = view.find((item) => item.role === "assistant")?.files ?? [];
    expect(files.map((file) => file.op)).toEqual(["create", "modify", "delete"]);
    expect(files[0]?.lines.map((line) => line.kind)).toEqual(["add", "add"]);
    expect(files[1]?.lines.map((line) => line.kind)).toEqual(["del", "add", "ctx"]);
    expect(files[2]?.lines.map((line) => line.kind)).toEqual(["del"]);
    expect(session.status).toBe("done");

    const spawnCall = running?.spawns[0];
    expect(spawnCall?.cwd).toBe(workspace);
    expect(spawnCall?.envHasKey).toBe(true);
    expect(spawnCall?.args).toEqual([fixture, "agent", "stdio"]);
    expect(spawnCall?.args.join(" ")).not.toContain(secret);
    expect(frames.some((frame) => frame.type === "event" && frame.event?.type === "assistant.delta")).toBe(true);
  });

  it("strips the key from the session and the log", async () => {
    process.env.CURSOR_API_KEY = secret;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "leak";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: `请勿回显 ${secret}` }),
    });
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.status === "done";
    });
    const session = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) => res.text());
    const log = await fetch(`http://127.0.0.1:${port}/api/logs/${created.id}`).then((res) => res.text());
    const disk = fs.readFileSync(path.join(home, "logs", `${created.id}.jsonl`), "utf8");
    for (const body of [session, log, disk]) {
      expect(body).not.toContain(secret);
      expect(body).toContain("[redacted]");
    }
  });

  it("runs two sessions at once and still refuses a second message in the same one", async () => {
    process.env.CURSOR_API_KEY = secret;
    process.env.CURSOR_API_KEYS = "cursor_other_key_super_secret_ccc3";
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "hold";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const first = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const started = await fetch(`http://127.0.0.1:${port}/api/sessions/${first.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "停住" }),
    });
    expect(started.status).toBe(200);
    const second = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const parallel = await fetch(`http://127.0.0.1:${port}/api/sessions/${second.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "同时跑" }),
    });
    expect(parallel.status).toBe(200);
    await waitFor(async () => {
      const health = (await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.json())) as HealthResponse;
      return health.runningSessionIds.length === 2;
    });
    const again = await fetch(`http://127.0.0.1:${port}/api/sessions/${first.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "同一会话再来" }),
    });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ message: "这个会话已有任务在运行" });
    const stopped = await fetch(`http://127.0.0.1:${port}/api/sessions/${first.id}/stop`, { method: "POST" });
    expect(stopped.status).toBe(200);
    await waitFor(async () => {
      const health = (await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.json())) as HealthResponse;
      return health.runningSessionIds.length === 1 && health.runningSessionIds[0] === second.id;
    });
    const firstPid = running?.spawns[0]?.pid;
    expect(firstPid).toBeTruthy();
    expect(alive(firstPid)).toBe(true);
    const removed = await fetch(`http://127.0.0.1:${port}/api/sessions/${first.id}`, { method: "DELETE" });
    expect(removed.status).toBe(200);
    await waitFor(async () => !alive(firstPid));
    expect(alive(running?.spawns[1]?.pid)).toBe(true);
    expect(running?.spawns).toHaveLength(2);
  });

  it("switches keys before any reply and keeps both secrets out of the session", async () => {
    const bad = "cursor_bad_key_super_secret_aaa1";
    const good = "cursor_good_key_super_secret_bbb2";
    delete process.env.CURSOR_API_KEY;
    process.env.CURSOR_API_KEYS = `${bad},${good}`;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "rotate";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace, model: "composer-test" }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const posted = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "你好" }),
    });
    expect(posted.status).toBe(200);
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.status === "done";
    });

    expect(running?.spawns).toHaveLength(2);
    expect(running?.spawns[0]?.keyHint).toBe("••••aaa1");
    expect(running?.spawns[1]?.keyHint).toBe("••••bbb2");
    expect(running?.spawns.every((spawn) => spawn.envHasPool === false)).toBe(true);
    for (const spawn of running?.spawns ?? []) {
      expect(spawn.args.join(" ")).not.toContain(bad);
      expect(spawn.args.join(" ")).not.toContain(good);
    }

    const session = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) => res.text());
    const log = await fetch(`http://127.0.0.1:${port}/api/logs/${created.id}`).then((res) => res.text());
    const view = blocksToView((JSON.parse(session) as SessionResponse).blocks);
    expect(view.find((item) => item.role === "assistant")?.text).toBe("已收到：你好。");
    expect(session).not.toContain("session.error");
    expect(session).not.toContain(bad);
    expect(session).not.toContain(good);
    expect(log).toContain("已切换密钥");
    expect(log).not.toContain(bad);
    expect(log).not.toContain(good);

    const again = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "再来一句" }),
    });
    expect(again.status).toBe(200);
    await waitFor(async () => {
      const body = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return body.blocks.filter((block) => block.kind === "user").length === 2 && body.status === "done";
    });
    expect(running?.spawns).toHaveLength(2);
    expect(running?.spawns[1]?.keyHint).toBe("••••bbb2");
    expect(JSON.parse(await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) => res.text()))).not.toHaveProperty(
      "cliSessionId",
    );
  });

  it("does not switch after assistant output, on stop, or when the process cannot start", async () => {
    const bad = "cursor_bad_key_super_secret_aaa1";
    const good = "cursor_good_key_super_secret_bbb2";
    delete process.env.CURSOR_API_KEY;
    process.env.CURSOR_API_KEYS = `${bad},${good}`;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "partial";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "先说一句" }),
    });
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.status === "error";
    });
    const partial = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) => res.text());
    const partialLog = await fetch(`http://127.0.0.1:${port}/api/logs/${created.id}`).then((res) => res.text());
    expect(running?.spawns).toHaveLength(1);
    expect(partial).toContain("已经开始");
    expect(partial).toContain("运行失败");
    expect(partialLog).not.toContain("已切换密钥");
  });

  it("reports one Chinese error when every key is rejected", async () => {
    process.env.CURSOR_API_KEY = "cursor_bad_key_super_secret_aaa1";
    delete process.env.CURSOR_API_KEYS;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "rotate";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "你好" }),
    });
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.status === "error";
    });
    const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
      res.json(),
    )) as SessionResponse;
    expect(running?.spawns).toHaveLength(1);
    expect(session.blocks.some((block) => block.kind === "event" && block.event.type === "session.error" && block.event.message === "密钥不可用")).toBe(true);
  });

  it("stores a local key as a hint and refuses to delete an env key", async () => {
    delete process.env.CURSOR_API_KEY;
    delete process.env.CURSOR_API_KEYS;
    const token = "cursor_local_key_value_zzzz";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const rejected = await fetch(`http://127.0.0.1:${port}/api/keys`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "too-short" }),
    });
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toEqual({ message: "密钥无效" });

    const added = await fetch(`http://127.0.0.1:${port}/api/keys`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    expect(added.status).toBe(200);
    const hint = (await added.json()) as { id: string; hint: string; source: string };
    expect(hint).toEqual({ id: hint.id, hint: "••••zzzz", source: "local" });
    expect(JSON.stringify(hint)).not.toContain(token);

    const config = await fetch(`http://127.0.0.1:${port}/api/config`).then((res) => res.text());
    expect(config).not.toContain(token);
    expect(config).toContain("••••zzzz");
    expect(fs.readFileSync(path.join(home, "config.json"), "utf8")).not.toContain(token);
    expect(fs.statSync(path.join(home, "keys.json")).mode & 0o777).toBe(0o600);

    const removed = await fetch(`http://127.0.0.1:${port}/api/keys/${hint.id}`, { method: "DELETE" });
    expect(removed.status).toBe(200);
    const after = (await fetch(`http://127.0.0.1:${port}/api/config`).then((res) => res.json())) as { keys: unknown[] };
    expect(after.keys).toEqual([]);

    process.env.CURSOR_API_KEY = secret;
    const withEnv = (await fetch(`http://127.0.0.1:${port}/api/config`).then((res) => res.json())) as {
      keys: Array<{ id: string; source: string }>;
    };
    expect(withEnv.keys.map((item) => item.source)).toEqual(["env"]);
    const denied = await fetch(`http://127.0.0.1:${port}/api/keys/${withEnv.keys[0]?.id}`, { method: "DELETE" });
    expect(denied.status).toBe(400);
    expect(await denied.json()).toEqual({ message: "环境变量里的密钥请在启动环境里修改" });
  });

  it("does not switch when the process fails to start", async () => {
    delete process.env.CURSOR_API_KEY;
    process.env.CURSOR_API_KEYS = "cursor_bad_key_super_secret_aaa1,cursor_good_key_super_secret_bbb2";
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    home = fs.mkdtempSync(path.join(os.tmpdir(), "omc-home-"));
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), "omc-repo-"));
    running = createApp({
      home,
      spawnImpl: () => {
        const stderr = new PassThrough();
        const child = new EventEmitter() as ChildProcess;
        child.stdout = null;
        child.stderr = stderr as ChildProcess["stderr"];
        child.kill = () => true;
        setImmediate(() => {
          stderr.write("Error: unauthenticated API key\n");
          child.emit("error", Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }));
        });
        return child;
      },
    });
    const port = await listen(running);
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace, cursorBin: `node ${fixture}` }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const posted = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "启动不了" }),
    });
    expect(posted.status).toBe(200);
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.status === "error";
    });
    const session = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) => res.text());
    const log = await fetch(`http://127.0.0.1:${port}/api/logs/${created.id}`).then((res) => res.text());
    expect(running.spawns).toHaveLength(1);
    expect(session).toContain("启动失败");
    expect(session).not.toContain("密钥不可用");
    expect(log).not.toContain("已切换密钥");
  });

  it("stores several CURSOR_API_KEY values from settings without echoing them", async () => {
    delete process.env.CURSOR_API_KEY;
    delete process.env.CURSOR_API_KEYS;
    const first = "cursor_settings_key_super_aaa1";
    const second = "cursor_settings_key_super_bbb2";
    const port = await boot();
    for (const token of [first, second]) {
      const added = await fetch(`http://127.0.0.1:${port}/api/keys`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token }),
      });
      expect(added.status).toBe(200);
    }
    const config = await fetch(`http://127.0.0.1:${port}/api/config`).then((res) => res.text());
    expect(config).toContain("••••aaa1");
    expect(config).toContain("••••bbb2");
    expect(config).not.toContain(first);
    expect(config).not.toContain(second);
    const health = (await fetch(`http://127.0.0.1:${port}/api/health`).then((res) => res.json())) as { keyCount: number };
    expect(health.keyCount).toBe(2);
  });

  it("plans, reviews, and attaches a file inside the same session", async () => {
    process.env.CURSOR_API_KEY = secret;
    delete process.env.CURSOR_API_KEYS;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "ok";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    fs.writeFileSync(path.join(workspace, "note.txt"), "hello");
    fs.mkdirSync(path.join(workspace, "node_modules"));
    fs.writeFileSync(path.join(workspace, "node_modules", "skip.js"), "nope");
    const listed = (await fetch(`http://127.0.0.1:${port}/api/files?q=note`).then((res) => res.json())) as {
      files: string[];
    };
    expect(listed.files).toContain("note.txt");
    expect(listed.files.join(" ")).not.toContain("node_modules");

    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const body = new FormData();
    body.set("file", new File([Buffer.from("see me")], "note.txt", { type: "text/plain" }));
    const uploaded = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/attachments`, {
      method: "POST",
      body,
    });
    expect(uploaded.status).toBe(200);
    const meta = (await uploaded.json()) as { id: string; name: string; kind: string };
    expect(meta).toMatchObject({ name: "note.txt", kind: "file" });
    const tooBig = new FormData();
    tooBig.set("file", new File([Buffer.alloc(5 * 1024 * 1024 + 1)], "big.bin", { type: "application/octet-stream" }));
    const rejected = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/attachments`, {
      method: "POST",
      body: tooBig,
    });
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toEqual({ message: "文件太大" });

    const planned = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "改登录", mode: "plan", attachmentIds: [meta.id] }),
    });
    expect(planned.status).toBe(200);
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.status === "done";
    });
    expect(running?.spawns[0]?.args).toEqual([fixture, "agent", "stdio"]);
    expect(running?.spawns[0]?.args.join(" ")).not.toContain(secret);
    const plannedSession = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) => res.text());
    expect(plannedSession).toContain("请先给出计划，先不要改文件。");
    expect(plannedSession).toContain("note.txt");

    const reviewed = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "", mode: "review" }),
    });
    expect(reviewed.status).toBe(200);
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.blocks.filter((block) => block.kind === "user").length === 2 && session.status === "done";
    });
    expect(running?.spawns).toHaveLength(1);
    const reviewedSession = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) => res.text());
    expect(reviewedSession).toContain("请审查代码，只列出问题、原因和建议，不要改文件。");
    const session = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) => res.text());
    expect(session).not.toContain("see me");
    expect(session).toContain("note.txt");
  });

  it("runs a goal with agent permissions and a /goal prompt", async () => {
    process.env.CURSOR_API_KEY = secret;
    delete process.env.CURSOR_API_KEYS;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "ok";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const posted = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "把登录改成中文", mode: "goal" }),
    });
    expect(posted.status).toBe(200);
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.status === "done";
    });
    expect(running?.spawns[0]?.args).toEqual([fixture, "agent", "stdio"]);
    const goalSession = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) => res.text());
    expect(goalSession).toContain("目标：把登录改成中文");
    expect(goalSession).not.toContain("/goal");
    const stored = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
      res.json(),
    )) as SessionResponse;
    const deltas = stored.blocks.filter((block) => block.kind === "event" && block.event.type === "assistant.delta");
    expect(deltas).toHaveLength(2);
    const first = deltas[0];
    expect(first?.kind).toBe("event");
    if (!first || first.kind !== "event" || first.event.type !== "assistant.delta") {
      throw new Error("缺少合并后的助手增量");
    }
    expect(first.event.text).toContain("已收到：");
    expect(first.event.text).toContain("目标：把登录改成中文");
    const sessionFile = fs.readdirSync(path.join(home, "sessions")).find((name) => name.endsWith(".json"));
    expect(sessionFile).toBeTruthy();
    expect(fs.statSync(path.join(home, "sessions", sessionFile!)).mode & 0o777).toBe(0o600);
  });

  it("runs debug with /debug and records usage from the result", async () => {
    process.env.CURSOR_API_KEY = secret;
    delete process.env.CURSOR_API_KEYS;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "ok";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const posted = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "测试 401", mode: "debug" }),
    });
    expect(posted.status).toBe(200);
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.status === "done";
    });
    expect(running?.spawns[0]?.args).toEqual([fixture, "agent", "stdio"]);
    const debugSession = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) => res.text());
    expect(debugSession).toContain("现象：测试 401");
    expect(debugSession).not.toContain("/debug");
    const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
      res.json(),
    )) as SessionResponse;
    expect(session.usageTotals?.inputTokens).toBe(120);
    expect(session.blocks.some((block) => block.kind === "event" && block.event.type === "usage.reported")).toBe(true);
  });

  it("renames a session and keeps a custom title on later messages", async () => {
    process.env.CURSOR_API_KEY = secret;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const bad = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "   " }),
    });
    expect(bad.status).toBe(400);
    const renamed = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "  我的规划  " }),
    });
    expect(renamed.status).toBe(200);
    expect(await renamed.json()).toMatchObject({ id: created.id, title: "我的规划" });
    const listed = (await fetch(`http://127.0.0.1:${port}/api/sessions`).then((res) => res.json())) as Array<
      Record<string, unknown>
    >;
    expect(listed.find((item) => item.id === created.id)?.title).toBe("我的规划");
    await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "这条不该改标题" }),
    });
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.status === "done";
    });
    const after = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
      res.json(),
    )) as SessionResponse;
    expect(after.title).toBe("我的规划");
  });

  it("deletes a session but refuses while it is running", async () => {
    process.env.CURSOR_API_KEY = secret;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "hold";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "挂着", mode: "agent" }),
    });
    await waitFor(async () => {
      const health = (await fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.json())) as HealthResponse;
      return health.busy;
    });
    const denied = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`, { method: "DELETE" });
    expect(denied.status).toBe(409);
    process.env.FIXTURE_MODE = "ok";
    await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/stop`, { method: "POST" });
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.status !== "running";
    });
    const other = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const removed = await fetch(`http://127.0.0.1:${port}/api/sessions/${other.id}`, { method: "DELETE" });
    expect(removed.status).toBe(200);
    const missing = await fetch(`http://127.0.0.1:${port}/api/sessions/${other.id}`);
    expect(missing.status).toBe(404);
  });

  it("syncs third-party settings into grok config and runs without cursor keys", async () => {
    delete process.env.CURSOR_API_KEY;
    delete process.env.CURSOR_API_KEYS;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const saved = await fetch(`http://127.0.0.1:${port}/api/provider`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        enabled: true,
        baseUrl: "https://api.example.com/v1",
        modelId: "demo-model",
        apiBackend: "chat_completions",
        setAsDefault: true,
        token: "provider_secret_key_123456",
      }),
    });
    expect(saved.status).toBe(200);
    const health = await fetch(`http://127.0.0.1:${port}/api/health`).then((res) => res.json());
    expect(health).toMatchObject({ providerConfigured: true, ok: true });
    const toml = fs.readFileSync(path.join(home, "grok-config.toml"), "utf8");
    expect(toml).toContain("oh-my-cursor-gateway");
    expect(toml).toContain("https://api.example.com/v1");
    expect(toml).toContain("oh-my-cursor models begin");
    expect(toml).toContain('default = "oh-my-cursor-gateway"');
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const started = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "第三方测试" }),
    });
    expect(started.status).toBe(200);
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.status === "done";
    });
  });

  it("serves branch and session diff endpoints", async () => {
    process.env.CURSOR_API_KEY = secret;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "ok";
    const port = await boot();
    execFileSync("git", ["init", "-b", "main"], { cwd: workspace });
    execFileSync("git", ["config", "user.email", "t@example.com"], { cwd: workspace });
    execFileSync("git", ["config", "user.name", "test"], { cwd: workspace });
    fs.writeFileSync(path.join(workspace, "tracked.txt"), "v1\n");
    execFileSync("git", ["add", "tracked.txt"], { cwd: workspace });
    execFileSync("git", ["commit", "-m", "init"], { cwd: workspace });
    fs.writeFileSync(path.join(workspace, "tracked.txt"), "v2\n");
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const branch = (await fetch(`http://127.0.0.1:${port}/api/diff/branch`).then((res) => res.json())) as {
      files: Array<{ path: string; lines: Array<{ kind: string }> }>;
    };
    expect(branch.files.some((file) => file.path === "tracked.txt")).toBe(true);
    expect(branch.files.find((file) => file.path === "tracked.txt")?.lines.some((line) => line.kind === "add")).toBe(
      true,
    );

    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?sessionId=${created.id}`);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });
    const done = new Promise<void>((resolve) => {
      socket.on("message", (data) => {
        const frame = JSON.parse(String(data)) as { type: string; event?: { type: string } };
        if (frame.type === "event" && frame.event?.type === "session.finished") resolve();
      });
    });
    await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "你好" }),
    });
    await done;
    socket.close();
    const sessionDiff = (await fetch(`http://127.0.0.1:${port}/api/diff/session/${created.id}`).then((res) =>
      res.json(),
    )) as { files: Array<{ op: string }> };
    expect(sessionDiff.files.map((file) => file.op)).toEqual(["create", "modify", "delete"]);
  });

  it("distinguishes unconfigured, invalid, and non-git workspace on /api/diff/branch without 400", async () => {
    const port = await boot();

    const unconfiguredRes = await fetch(`http://127.0.0.1:${port}/api/diff/branch`);
    expect(unconfiguredRes.status).toBe(200);
    const unconfigured = (await unconfiguredRes.json()) as { status?: string; baseLabel: string; files: unknown[] };
    expect(unconfigured.status).toBe("unconfigured");
    expect(unconfigured.baseLabel).toBe("未选择工作区");
    expect(unconfigured.files).toEqual([]);

    const missingPath = path.join(workspace, "does-not-exist");
    fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ workspaceRoot: missingPath }));
    const invalidRes = await fetch(`http://127.0.0.1:${port}/api/diff/branch`);
    expect(invalidRes.status).toBe(200);
    const invalid = (await invalidRes.json()) as { status?: string; error?: string; files: unknown[] };
    expect(invalid.status).toBe("invalid");
    expect(invalid.error).toContain(missingPath);
    expect(invalid.files).toEqual([]);

    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const nonGitRes = await fetch(`http://127.0.0.1:${port}/api/diff/branch`);
    expect(nonGitRes.status).toBe(200);
    const nonGit = (await nonGitRes.json()) as { status?: string; baseLabel: string; error?: string; files: unknown[] };
    expect(nonGit.status).toBe("not_git");
    expect(nonGit.baseLabel).toBe("当前目录不是 Git 仓库");
    expect(nonGit.error).toBe("当前目录不是 Git 仓库");
    expect(nonGit.files).toEqual([]);

    const stageRes = await fetch(`http://127.0.0.1:${port}/api/diff/stage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ all: true }),
    });
    expect(stageRes.status).toBe(400);
  });

  it("records an ACP content diff once, a renamed edit, and a path-only edit", async () => {
    process.env.CURSOR_API_KEY = secret;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "acp-files";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace, cursorBin: `node ${fixture}` }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?sessionId=${created.id}`);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });
    const done = new Promise<void>((resolve) => {
      socket.on("message", (data) => {
        const frame = JSON.parse(String(data)) as { type: string; event?: { type: string } };
        if (frame.type === "event" && frame.event?.type === "session.finished") resolve();
      });
    });
    await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "改三个文件" }),
    });
    await done;
    socket.close();
    const sessionDiff = (await fetch(`http://127.0.0.1:${port}/api/diff/session/${created.id}`).then((res) =>
      res.json(),
    )) as { files: Array<{ path: string; op: string; lines: Array<{ kind: string; text: string }> }> };
    expect(sessionDiff.files.map((file) => file.path)).toEqual(["src/app.ts", "notes.txt", "README.md"]);
    expect(sessionDiff.files[0]?.lines.map((line) => line.text)).toEqual(["旧", "新"]);
    expect(sessionDiff.files[1]?.lines.map((line) => line.kind)).toEqual(["del", "add"]);
    expect(sessionDiff.files[2]?.lines).toEqual([]);
    expect(sessionDiff.files.some((file) => file.path === "secret.txt")).toBe(false);
    expect(sessionDiff.files.some((file) => file.path === "src/other.ts")).toBe(false);
  });

  it("stores a successful plan and executes that saved body", async () => {
    process.env.CURSOR_API_KEY = secret;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "ok";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?sessionId=${created.id}`);
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });
    const finished = () =>
      new Promise<void>((resolve) => {
        const onMessage = (data: WebSocket.RawData) => {
          const frame = JSON.parse(String(data)) as { type: string; event?: { type: string } };
          if (frame.type === "event" && frame.event?.type === "session.finished") {
            socket.off("message", onMessage);
            resolve();
          }
        };
        socket.on("message", onMessage);
      });
    let done = finished();
    await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "改登录", mode: "plan" }),
    });
    await done;
    const listed = (await fetch(`http://127.0.0.1:${port}/api/plans?sessionId=${created.id}`).then((res) =>
      res.json(),
    )) as Array<{ id: string; status: string; title: string }>;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ status: "draft", title: "改登录" });
    const detail = (await fetch(`http://127.0.0.1:${port}/api/plans/${listed[0]?.id}`).then((res) => res.json())) as {
      body: string;
    };
    expect(detail.body).toContain("改登录");
    const renamed = await fetch(`http://127.0.0.1:${port}/api/plans/${listed[0]?.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "登录计划", body: "1. 改表单" }),
    });
    expect(renamed.status).toBe(200);

    done = finished();
    const executed = await fetch(`http://127.0.0.1:${port}/api/plans/${listed[0]?.id}/execute`, { method: "POST" });
    expect(executed.status).toBe(200);
    await done;
    const after = (await fetch(`http://127.0.0.1:${port}/api/plans/${listed[0]?.id}`).then((res) => res.json())) as {
      status: string;
    };
    expect(after.status).toBe("done");
    expect(running?.spawns).toHaveLength(1);
    expect(running?.spawns[0]?.args).toEqual([fixture, "agent", "stdio"]);
    const executedSession = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) => res.text());
    expect(executedSession).toContain("请按下面的计划执行");
    expect(executedSession).toContain("1. 改表单");
    const blocked = await fetch(`http://127.0.0.1:${port}/api/plans/${listed[0]?.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: "discarded" }),
    });
    expect(blocked.status).toBe(409);
    socket.close();
  });

  it("prefixes history only after the agent process starts again", async () => {
    process.env.CURSOR_API_KEY = secret;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "echo-exit";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const first = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "第一句" }),
    });
    expect(first.status).toBe(200);
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.status === "done";
    });
    const opened = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) => res.text());
    expect(opened).not.toContain("进程刚启动");
    await new Promise((resolve) => setTimeout(resolve, 200));

    const second = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "第二句" }),
    });
    expect(second.status).toBe(200);
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.blocks.filter((block) => block.kind === "user").length === 2 && session.status === "done";
    });
    expect(running?.spawns).toHaveLength(2);
    const resumed = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) => res.text());
    expect(resumed).toContain("进程刚启动");
    expect(resumed).toContain("用户：第一句");
    expect(resumed).toContain("用户现在说：");
  });

  it("keeps the second prompt on the same process free of the history prefix", async () => {
    process.env.CURSOR_API_KEY = secret;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "echo";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    for (const text of ["甲", "乙"]) {
      const posted = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      });
      expect(posted.status).toBe(200);
      await waitFor(async () => {
        const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
          res.json(),
        )) as SessionResponse;
        return session.status === "done" && session.blocks.some((block) => block.kind === "user" && block.text === text);
      });
    }
    expect(running?.spawns).toHaveLength(1);
    const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
      res.json(),
    )) as SessionResponse;
    const replies = blocksToView(session.blocks).filter((item) => item.role === "assistant");
    expect(replies[1]?.text).toBe("乙");
    expect(replies[1]?.text).not.toContain("进程刚启动");
  });

  it("rejects writes in review and allows them in agent mode", async () => {
    process.env.CURSOR_API_KEY = secret;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "permissions";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const reviewed = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "看一下", mode: "review" }),
    });
    expect(reviewed.status).toBe(200);
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.status === "done";
    });
    const reviewText = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) => res.text());
    expect(reviewText).toContain("first:selected:reject");
    expect(reviewText).toContain("second:cancelled:");

    const acted = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "改一下", mode: "agent" }),
    });
    expect(acted.status).toBe(200);
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.blocks.filter((block) => block.kind === "user").length === 2 && session.status === "done";
    });
    const agentText = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) => res.text());
    expect(agentText).toContain("first:selected:allow");
    expect(agentText).toContain("second:selected:allow-only");
  });

  it("records usage windows, plans, and notices from the agent", async () => {
    process.env.CURSOR_API_KEY = secret;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "updates";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const posted = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "做计划", mode: "plan" }),
    });
    expect(posted.status).toBe(200);
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.status === "done";
    });
    const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
      res.json(),
    )) as SessionResponse;
    const view = blocksToView(session.blocks);
    expect(view.find((item) => item.role === "notice")?.text).toContain("上下文快满了");
    expect(session.blocks.some((block) => block.kind === "event" && block.event.type === "context.reported" && block.event.used === 1200 && block.event.size === 8000)).toBe(true);
    const usage = session.blocks.find((block) => block.kind === "event" && block.event.type === "usage.reported");
    expect(usage).toBeUndefined();
    const listed = (await fetch(`http://127.0.0.1:${port}/api/plans?sessionId=${created.id}`).then((res) =>
      res.json(),
    )) as Array<{ id: string }>;
    expect(listed).toHaveLength(1);
    const detail = (await fetch(`http://127.0.0.1:${port}/api/plans/${listed[0]?.id}`).then((res) => res.json())) as {
      body: string;
    };
    expect(detail.body).toContain("先改登录");
  });

  it("sends a small png as an image block", async () => {
    process.env.CURSOR_API_KEY = secret;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "echo";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as SessionResponse;
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    const body = new FormData();
    body.set("file", new File([png], "dot.png", { type: "image/png" }));
    const uploaded = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/attachments`, {
      method: "POST",
      body,
    });
    expect(uploaded.status).toBe(200);
    const meta = (await uploaded.json()) as { id: string; kind: string };
    expect(meta.kind).toBe("image");
    const posted = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "看图", attachmentIds: [meta.id] }),
    });
    expect(posted.status).toBe(200);
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.status === "done";
    });
    const session = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) => res.text());
    expect(session).toContain("图片块 1");
    expect(session).not.toContain("用户附上了这些文件");
  });

  it("runs a workspace command from the terminal endpoint", async () => {
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace }),
    });
    const ran = await fetch(`http://127.0.0.1:${port}/api/terminal`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ command: "printf term-ok" }),
    });
    expect(ran.status).toBe(200);
    expect(await ran.json()).toMatchObject({ exitCode: 0, output: "term-ok" });
    const empty = await fetch(`http://127.0.0.1:${port}/api/terminal`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ command: "  " }),
    });
    expect(empty.status).toBe(400);
  });

  it("serves the built page without hiding the api", async () => {
    const webRoot = fs.mkdtempSync(path.join(os.tmpdir(), "omc-web-"));
    fs.writeFileSync(path.join(webRoot, "index.html"), "<title>oh-my-cursor</title>");
    home = fs.mkdtempSync(path.join(os.tmpdir(), "omc-home-"));
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), "omc-repo-"));
    running = createApp({ home, webRoot });
    const port = await listen(running);
    const page = await fetch(`http://127.0.0.1:${port}/`);
    expect(await page.text()).toContain("oh-my-cursor");
    const health = await fetch(`http://127.0.0.1:${port}/api/health`);
    expect(health.headers.get("content-type")).toContain("application/json");
    fs.rmSync(webRoot, { recursive: true, force: true });
  });
});

function alive(pid: number | undefined): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitFor(predicate: () => Promise<boolean>): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < 5000) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error("timed out");
}
