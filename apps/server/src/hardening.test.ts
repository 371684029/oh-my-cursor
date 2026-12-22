import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createApp, type RunningApp } from "./app.js";
import { planStore } from "./plans.js";
import { tokenizeCommand } from "./runner.js";
import { isAllowedHost, isAllowedOrigin } from "./security.js";
import { sessionStore } from "./store.js";

const fixture = fileURLToPath(new URL("../../../scripts/fixture-agent.mjs", import.meta.url));
const secret = "cursor_test_key_super_secret_value";

let home = "";
let workspace = "";
let running: RunningApp | null = null;
const previousEnv = {
  key: process.env.CURSOR_API_KEY,
  bin: process.env.CURSOR_CLI_BIN,
  mode: process.env.FIXTURE_MODE,
  grokConfig: process.env.OH_MY_CURSOR_GROK_CONFIG,
};

function restoreEnv(): void {
  if (previousEnv.key === undefined) delete process.env.CURSOR_API_KEY;
  else process.env.CURSOR_API_KEY = previousEnv.key;
  if (previousEnv.bin === undefined) delete process.env.CURSOR_CLI_BIN;
  else process.env.CURSOR_CLI_BIN = previousEnv.bin;
  if (previousEnv.mode === undefined) delete process.env.FIXTURE_MODE;
  else process.env.FIXTURE_MODE = previousEnv.mode;
  if (previousEnv.grokConfig === undefined) delete process.env.OH_MY_CURSOR_GROK_CONFIG;
  else process.env.OH_MY_CURSOR_GROK_CONFIG = previousEnv.grokConfig;
}

async function boot(existingHome?: string): Promise<number> {
  home = existingHome ?? fs.mkdtempSync(path.join(os.tmpdir(), "omc-harden-home-"));
  workspace = workspace || fs.mkdtempSync(path.join(os.tmpdir(), "omc-harden-repo-"));
  process.env.OH_MY_CURSOR_GROK_CONFIG = path.join(home, "grok-config.toml");
  running = createApp({ home });
  await new Promise<void>((resolve) => {
    running!.server.listen(0, "127.0.0.1", () => resolve());
  });
  return (running.server.address() as AddressInfo).port;
}

afterEach(async () => {
  await running?.close();
  running = null;
  restoreEnv();
  if (home) fs.rmSync(home, { recursive: true, force: true });
  if (workspace) fs.rmSync(workspace, { recursive: true, force: true });
  home = "";
  workspace = "";
});

describe("1.0.0 hardening & reliability", () => {
  it("parses quoted command paths containing spaces", () => {
    expect(tokenizeCommand('"/opt/My Tools/cursor agent" --verbose')).toEqual([
      "/opt/My Tools/cursor agent",
      "--verbose",
    ]);
    expect(tokenizeCommand("'C:\\Program Files\\agent.exe' --foo")).toEqual([
      "C:\\Program Files\\agent.exe",
      "--foo",
    ]);
  });

  it("enforces local Host and Origin guards and ignores client-supplied forwarded headers", () => {
    const previousAllowed = process.env.OH_MY_CURSOR_ALLOWED_HOSTS;
    const previousAppUrl = process.env.APP_URL;
    delete process.env.OH_MY_CURSOR_ALLOWED_HOSTS;
    delete process.env.APP_URL;

    try {
      expect(isAllowedHost({ headers: { host: "127.0.0.1:38787" } })).toBe(true);
      expect(isAllowedHost({ headers: { host: "localhost:38787" } })).toBe(true);
      expect(isAllowedHost({ headers: { host: "evil.example:38787" } })).toBe(false);
      expect(isAllowedHost({ headers: { host: "ais-dev-unlisted-123.asia-east1.run.app" } })).toBe(false);
      expect(
        isAllowedHost({
          headers: {
            host: "evil.example:38787",
            "x-forwarded-host": "evil.example:38787",
            "x-forwarded-proto": "https",
            "x-forwarded-for": "1.2.3.4",
          },
        }),
      ).toBe(false);
      expect(
        isAllowedOrigin({
          headers: {
            host: "127.0.0.1:38787",
            origin: "https://evil.example",
            "x-forwarded-host": "evil.example",
          },
        }),
      ).toBe(false);
      process.env.OH_MY_CURSOR_ALLOWED_HOSTS = "preview.example.run.app";
      expect(isAllowedHost({ headers: { host: "preview.example.run.app" } })).toBe(true);
      delete process.env.OH_MY_CURSOR_ALLOWED_HOSTS;

      process.env.APP_URL = "https://ais-dev-allowed-123.asia-east1.run.app";
      expect(isAllowedHost({ headers: { host: "ais-dev-allowed-123.asia-east1.run.app" } })).toBe(true);
      expect(isAllowedHost({ headers: { host: "ais-dev-other-456.asia-east1.run.app" } })).toBe(false);
    } finally {
      if (previousAllowed === undefined) delete process.env.OH_MY_CURSOR_ALLOWED_HOSTS;
      else process.env.OH_MY_CURSOR_ALLOWED_HOSTS = previousAllowed;
      if (previousAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = previousAppUrl;
    }

    expect(
      isAllowedOrigin({
        headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:5173" },
      }),
    ).toBe(true);
    expect(
      isAllowedOrigin({
        headers: { host: "127.0.0.1:3000", origin: "https://evil.example" },
      }),
    ).toBe(false);
  });

  it("blocks cross-origin API mutations and WebSocket upgrades with 403", async () => {
    const port = await boot();
    const res = await fetch(`http://127.0.0.1:${port}/api/sessions`, {
      method: "POST",
      headers: { Origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);

    const wsError = await new Promise<number | string>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/terminal`, {
        headers: { Origin: "https://evil.example" },
      });
      ws.on("unexpected-response", (_req, response) => resolve(response.statusCode ?? 0));
      ws.on("error", (err) => resolve(err.message));
    });
    expect(wsError).toBe(403);
  });

  it("recovers orphaned running sessions and plans on startup", async () => {
    const preHome = fs.mkdtempSync(path.join(os.tmpdir(), "omc-recover-"));
    const sessions = sessionStore(preHome);
    const plans = planStore(preHome);
    const session = sessions.create();
    session.status = "running";
    sessions.write(session, { immediate: true });
    const plan = plans.create({ sessionId: session.id, prompt: "计划", body: "1. 步骤" });
    plans.mark(plan.id, "running");

    const port = await boot(preHome);
    const loadedSession = (await fetch(`http://127.0.0.1:${port}/api/sessions/${session.id}`).then((r) =>
      r.json(),
    )) as { status: string };
    const loadedPlan = (await fetch(`http://127.0.0.1:${port}/api/plans/${plan.id}`).then((r) => r.json())) as {
      status: string;
    };
    expect(loadedSession.status).toBe("error");
    expect(loadedPlan.status).toBe("draft");
  });

  it("cleans up attachments and logs when deleting a session", async () => {
    const port = await boot();
    const session = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((r) =>
      r.json(),
    )) as { id: string };
    const form = new FormData();
    form.set("file", new Blob(["hello"], { type: "text/plain" }), "note.txt");
    const meta = (await fetch(`http://127.0.0.1:${port}/api/sessions/${session.id}/attachments`, {
      method: "POST",
      body: form,
    }).then((r) => r.json())) as { id: string };

    const downloaded = await fetch(`http://127.0.0.1:${port}/api/attachments/${meta.id}`);
    expect(downloaded.status).toBe(200);
    expect(downloaded.headers.get("content-type")).toContain("application/octet-stream");
    expect(downloaded.headers.get("content-disposition")).toContain("attachment");
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const image = new FormData();
    image.set("file", new Blob([png], { type: "text/html" }), "pic.html");
    const picture = (await fetch(`http://127.0.0.1:${port}/api/sessions/${session.id}/attachments`, {
      method: "POST",
      body: image,
    }).then((r) => r.json())) as { id: string };
    const inline = await fetch(`http://127.0.0.1:${port}/api/attachments/${picture.id}`);
    expect(inline.headers.get("content-type")).toContain("image/png");
    expect(inline.headers.get("content-disposition")).toBeNull();
    const deleted = await fetch(`http://127.0.0.1:${port}/api/sessions/${session.id}`, { method: "DELETE" });
    expect(deleted.status).toBe(200);
    expect((await fetch(`http://127.0.0.1:${port}/api/attachments/${meta.id}`)).status).toBe(404);
  });

  it("emits plan.created event on plan turn completion and rejects invalid TOML in grok-config", async () => {
    process.env.CURSOR_API_KEY = secret;
    process.env.CURSOR_CLI_BIN = `node ${fixture}`;
    process.env.FIXTURE_MODE = "ok";
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace, cursorBin: `node ${fixture}`, model: "composer-1" }),
    });

    const badToml = await fetch(`http://127.0.0.1:${port}/api/grok-config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: "[models]\na = 1\n[models]\nb = 2\n" }),
    });
    expect(badToml.status).toBe(400);

    const session = (await fetch(`http://127.0.0.1:${port}/api/sessions`, { method: "POST" }).then((r) =>
      r.json(),
    )) as { id: string };
    await fetch(`http://127.0.0.1:${port}/api/sessions/${session.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "规划一下 1.0.0", mode: "plan" }),
    });

    let blocks: Array<{ kind: string; event?: { type: string; planId?: string } }> = [];
    for (let i = 0; i < 40; i += 1) {
      const current = (await fetch(`http://127.0.0.1:${port}/api/sessions/${session.id}`).then((r) => r.json())) as {
        status: string;
        blocks: typeof blocks;
      };
      if (current.status === "done") {
        blocks = current.blocks;
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    const planEvent = blocks.find((b) => b.kind === "event" && b.event?.type === "plan.created");
    expect(planEvent?.event?.planId).toMatch(/^[0-9a-f-]{36}$/i);
  });

  it("streams terminal output over /ws/terminal and supports stopping a running command", async () => {
    const port = await boot();
    await fetch(`http://127.0.0.1:${port}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceRoot: workspace, cursorBin: "", model: "" }),
    });

    const frames = await new Promise<Array<{ type: string; data?: string; exitCode?: number }>>((resolve, reject) => {
      const collected: Array<{ type: string; data?: string; exitCode?: number }> = [];
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/terminal`);
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "run", command: 'node -e "console.log(\'chunk-1\'); setTimeout(() => console.log(\'chunk-2\'), 80)"' }));
      });
      ws.on("message", (raw) => {
        const frame = JSON.parse(String(raw)) as { type: string; data?: string; exitCode?: number };
        collected.push(frame);
        if (frame.type === "exit") {
          ws.close();
          resolve(collected);
        }
      });
      ws.on("error", reject);
    });
    const combined = frames
      .filter((f) => f.type === "chunk")
      .map((f) => f.data ?? "")
      .join("");
    expect(combined).toContain("chunk-1");
    expect(combined).toContain("chunk-2");
    expect(frames.at(-1)).toMatchObject({ type: "exit", exitCode: 0 });

    // Now test stopping a long-running command
    const stoppedFrame = await new Promise<{ type: string; stopped?: boolean }>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/terminal`);
      ws.on("open", () => {
        ws.send(JSON.stringify({ type: "run", command: "sleep 15" }));
        setTimeout(() => ws.send(JSON.stringify({ type: "stop" })), 150);
      });
      ws.on("message", (raw) => {
        const frame = JSON.parse(String(raw)) as { type: string; stopped?: boolean };
        if (frame.type === "exit") {
          ws.close();
          resolve(frame);
        }
      });
      ws.on("error", reject);
    });
    expect(stoppedFrame.stopped).toBe(true);
  });
});
