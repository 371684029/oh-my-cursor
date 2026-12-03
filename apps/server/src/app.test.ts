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
import { blocksToView, type SessionResponse } from "@oh-my-cursor/protocol";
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
  it("reports a missing key in Chinese", async () => {
    delete process.env.CURSOR_API_KEY;
    delete process.env.CURSOR_API_KEYS;
    const port = await boot();
    const health = await fetch(`http://127.0.0.1:${port}/api/health`).then((res) => res.json());
    expect(health).toMatchObject({ keyConfigured: false, keyCount: 0, message: "未配置密钥", ok: false });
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
      cursorBin: "",
      model: "composer-test",
      approval: "force",
      keys: [],
    });
    expect(JSON.stringify(config)).not.toContain("CURSOR_API_KEY");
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
    expect(await response.json()).toEqual({ message: "未配置密钥" });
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
    expect(view.find((item) => item.role === "assistant")?.tools.map((tool) => tool.name)).toEqual([
      "读取文件",
      "写入文件",
    ]);
    expect(view.find((item) => item.role === "assistant")?.files).toEqual([{ path: "notes.txt", op: "modify" }]);
    expect(session.status).toBe("done");

    const spawnCall = running?.spawns[0];
    expect(spawnCall?.cwd).toBe(workspace);
    expect(spawnCall?.envHasKey).toBe(true);
    expect(spawnCall?.args).toEqual([
      fixture,
      "-p",
      "--force",
      "--output-format",
      "stream-json",
      "--stream-partial-output",
      "--model",
      "composer-test",
      "你好",
    ]);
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

  it("allows only one running agent and can stop it", async () => {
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
    const rejected = await fetch(`http://127.0.0.1:${port}/api/sessions/${second.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "再来一条" }),
    });
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toEqual({ message: "已有任务在运行" });
    const stopped = await fetch(`http://127.0.0.1:${port}/api/sessions/${first.id}/stop`, { method: "POST" });
    expect(stopped.status).toBe(200);
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${first.id}`).then((res) =>
        res.json(),
      )) as SessionResponse;
      return session.status === "done" || session.status === "error";
    });
    expect(running?.spawns).toHaveLength(1);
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
    expect(running?.spawns).toHaveLength(3);
    expect(running?.spawns[2]?.keyHint).toBe("••••bbb2");
    expect(running?.spawns[2]?.args).toEqual(expect.arrayContaining(["--resume", "cli-fixture", "再来一句"]));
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
      body: JSON.stringify({ workspaceRoot: workspace }),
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
});

async function waitFor(predicate: () => Promise<boolean>): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < 5000) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error("timed out");
}
