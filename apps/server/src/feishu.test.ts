import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { feishuSign, postFeishu } from "./feishu.js";
import { createApp, type RunningApp } from "./app.js";

const fixture = fileURLToPath(new URL("../../../scripts/fixture-agent.mjs", import.meta.url));
const hook = "https://open.feishu.cn/open-apis/bot/v2/hook/hook-token-value";

describe("feishuSign", () => {
  it("is stable for the same timestamp and secret", () => {
    expect(feishuSign("1599360473", "demo-secret")).toBe(feishuSign("1599360473", "demo-secret"));
    expect(feishuSign("1599360473", "demo-secret")).not.toBe(feishuSign("1599360474", "demo-secret"));
  });
});

describe("postFeishu", () => {
  it("posts text and a signature without putting the secret in the address", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    await postFeishu({
      webhook: `${hook}?x=1`,
      secret: "demo-secret",
      text: "对话已完成\n修登录\nhttp://127.0.0.1:8787/",
      now: () => 1_599_360_473_000,
      fetchImpl: async (input, init) => {
        calls.push({ url: String(input), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
        return new Response("ok", { status: 200 });
      },
    });
    expect(calls[0]?.url).toBe(hook);
    expect(calls[0]?.body.sign).toBe(feishuSign("1599360473", "demo-secret"));
    expect(JSON.stringify(calls[0]?.body)).not.toContain("demo-secret");
  });
});

describe("notify route and turn delivery", () => {
  let home = "";
  let running: RunningApp | null = null;
  const previous = {
    key: process.env.CURSOR_API_KEY,
    bin: process.env.CURSOR_CLI_BIN,
    mode: process.env.FIXTURE_MODE,
  };

  afterEach(async () => {
    await running?.close();
    running = null;
    if (previous.key === undefined) delete process.env.CURSOR_API_KEY;
    else process.env.CURSOR_API_KEY = previous.key;
    if (previous.bin === undefined) delete process.env.CURSOR_CLI_BIN;
    else process.env.CURSOR_CLI_BIN = previous.bin;
    if (previous.mode === undefined) delete process.env.FIXTURE_MODE;
    else process.env.FIXTURE_MODE = previous.mode;
    fs.rmSync(home, { recursive: true, force: true });
  });

  async function boot(feishuFetch?: typeof fetch): Promise<number> {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "omc-notify-"));
    process.env.CURSOR_API_KEY = "cursor_test_key_super_secret_value";
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "ok";
    running = createApp({ home, feishuFetch });
    await new Promise<void>((resolve) => {
      running?.server.listen(0, "127.0.0.1", () => resolve());
    });
    return (running?.server.address() as AddressInfo).port;
  }

  it("hides the webhook and rejects a non-Feishu host", async () => {
    const port = await boot();
    const saved = await fetch(`http://127.0.0.1:${port}/api/notify`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ level: "all", webhook: hook, secret: "demo-secret-value" }),
    });
    const body = await saved.json();
    expect(saved.status).toBe(200);
    expect(JSON.stringify(body)).not.toContain("hook-token-value");
    expect(JSON.stringify(body)).not.toContain("demo-secret-value");
    expect(body).toMatchObject({ level: "all", webhookConfigured: true, secretConfigured: true });
    expect(fs.statSync(path.join(home, "notify.json")).mode & 0o777).toBe(0o600);

    const rejected = await fetch(`http://127.0.0.1:${port}/api/notify`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ level: "all", webhook: "https://evil.example/hook" }),
    });
    expect(rejected.status).toBe(400);
  });

  it("posts a success and a failure, and skips a stop, an empty hook, and a success under failures-only", async () => {
    const calls: string[] = [];
    const port = await boot(async (_input, init) => {
      calls.push(String(init?.body));
      return new Response("ok", { status: 200 });
    });
    await ready(port, home);
    const created = await createSession(port);
    await send(port, created, "先不配地址");
    await settled(port, created, "done");
    expect(calls).toHaveLength(0);

    await saveNotify(port, { level: "failures", webhook: hook });
    await send(port, created, "成功但不该发");
    await settled(port, created, "done");
    expect(calls).toHaveLength(0);

    await saveNotify(port, { level: "all" });
    await send(port, created, "这次该发");
    await settled(port, created, "done");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("对话已完成");

    process.env.FIXTURE_MODE = "partial";
    const failed = await createSession(port);
    await send(port, failed, "这次失败");
    await settled(port, failed, "error");
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain("对话未完成");

    process.env.FIXTURE_MODE = "hold";
    const heldId = await createSession(port);
    const held = await send(port, heldId, "挂着");
    expect(held.status).toBe(200);
    await waitFor(async () => {
      const health = (await fetch(`http://127.0.0.1:${port}/api/health`).then((res) => res.json())) as { busy: boolean };
      return health.busy;
    });
    await fetch(`http://127.0.0.1:${port}/api/sessions/${heldId}/stop`, { method: "POST" });
    await settled(port, heldId, "stopped");
    expect(calls).toHaveLength(2);
  });

  it("posts when a turn finishes and still finishes when Feishu rejects", async () => {
    const calls: string[] = [];
    const port = await boot(async () => {
      calls.push("sent");
      return new Response("no", { status: 500 });
    });
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: home, agentId: "cursor", cursorBin: `node ${fixture}`, model: "" }),
    });
    await fetch(`http://127.0.0.1:${port}/api/notify`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ level: "all", webhook: hook }),
    });
    const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) =>
      res.json(),
    )) as { id: string };
    const started = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "你好" }),
    });
    expect(started.status).toBe(200);
    await waitFor(async () => {
      const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}`).then((res) =>
        res.json(),
      )) as { status: string };
      return session.status === "done" && calls.length > 0;
    });
    const listed = await fetch(`http://127.0.0.1:${port}/api/logs/${created.id}`).then((res) => res.text());
    expect(listed).not.toContain("hook-token-value");
  });
});

async function ready(port: number, workspace: string): Promise<void> {
  const response = await fetch(`http://127.0.0.1:${port}/api/config`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspaceRoot: workspace, agentId: "cursor", cursorBin: `node ${fixture}`, model: "" }),
  });
  expect(response.status).toBe(200);
}

async function createSession(port: number): Promise<string> {
  const created = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((res) => res.json())) as {
    id: string;
  };
  return created.id;
}

function send(port: number, id: string, text: string): Promise<Response> {
  return fetch(`http://127.0.0.1:${port}/api/sessions/${id}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
}

async function saveNotify(port: number, body: Record<string, unknown>): Promise<void> {
  const response = await fetch(`http://127.0.0.1:${port}/api/notify`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(200);
}

async function settled(port: number, id: string, status: string): Promise<void> {
  await waitFor(async () => {
    const session = (await fetch(`http://127.0.0.1:${port}/api/sessions/${id}`).then((res) => res.json())) as {
      status: string;
      stopped?: boolean;
    };
    if (status === "stopped") return session.stopped === true && session.status !== "running";
    return session.status === status;
  });
}

async function waitFor(probe: () => Promise<boolean>): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < 8000) {
    if (await probe()) return;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error("timed out");
}
