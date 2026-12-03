import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
  bin: process.env.CURSOR_CLI_BIN,
  mode: process.env.FIXTURE_MODE,
};

function restoreEnv(): void {
  if (previous.key === undefined) delete process.env.CURSOR_API_KEY;
  else process.env.CURSOR_API_KEY = previous.key;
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
    const port = await boot();
    const health = await fetch(`http://127.0.0.1:${port}/api/health`).then((res) => res.json());
    expect(health).toMatchObject({ keyConfigured: false, message: "未配置密钥", ok: false });
  });

  it("rejects a workspace that is not an existing absolute directory", async () => {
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
