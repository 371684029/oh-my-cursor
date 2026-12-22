import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import type { RunDetailResponse, ShellCollabConfig, ShellWsFrame } from "@oh-my-cursor/protocol";
import { createApp, type RunningApp } from "./app.js";
import { ComposerConflictError, composerStore } from "./composerStore.js";
import { redactSnapshot } from "./redact.js";
import { isShareToken, shareStore } from "./shareStore.js";
import { deliverWebhook, signWebhookPayload, validateCallbackUrl } from "./webhook.js";

const fixture = fileURLToPath(new URL("../../../scripts/fixture-agent.mjs", import.meta.url));
const knownSecret = "cursor_test_v3_super_secret";

let home = "";
let workspace = "";
let running: RunningApp | null = null;

const savedEnv = {
  CURSOR_API_KEY: process.env.CURSOR_API_KEY,
  OH_MY_CURSOR_API_TOKEN: process.env.OH_MY_CURSOR_API_TOKEN,
  OH_MY_CURSOR_WEBHOOK_SECRET: process.env.OH_MY_CURSOR_WEBHOOK_SECRET,
  OH_MY_CURSOR_CALLBACK_ALLOWLIST: process.env.OH_MY_CURSOR_CALLBACK_ALLOWLIST,
  OH_MY_CURSOR_GROK_CONFIG: process.env.OH_MY_CURSOR_GROK_CONFIG,
  FIXTURE_MODE: process.env.FIXTURE_MODE,
};

function restoreEnv(): void {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

async function bootApp(options: { webhookFetchImpl?: typeof fetch; webhookDelaysMs?: number[] } = {}): Promise<number> {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "omc-v3-home-"));
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), "omc-v3-repo-"));
  process.env.OH_MY_CURSOR_GROK_CONFIG = path.join(home, "grok-config.toml");
  process.env.CURSOR_API_KEY = knownSecret;
  fs.writeFileSync(
    path.join(home, "config.json"),
    `${JSON.stringify({ workspaceRoot: workspace, agentId: "grok", cursorBin: `node ${fixture}`, model: "", approval: "force" }, null, 2)}\n`,
  );
  running = createApp({
    home,
    webhookFetchImpl: options.webhookFetchImpl,
    webhookDelaysMs: options.webhookDelaysMs ?? [0, 0, 0],
  });
  await new Promise<void>((resolve) => {
    running!.server.listen(0, "127.0.0.1", () => resolve());
  });
  return (running.server.address() as AddressInfo).port;
}

async function waitForRunEnd(port: number, runId: string, headers: Record<string, string> = {}): Promise<RunDetailResponse> {
  for (let i = 0; i < 60; i += 1) {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/runs/${runId}`, { headers });
    const body = (await res.json()) as RunDetailResponse;
    if (body.state !== "submitted" && body.state !== "working") return body;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  throw new Error(`Timed out waiting for run ${runId}`);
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

describe("v3.0.0 pure modules", () => {
  it("redactSnapshot removes known secrets and credential patterns", () => {
    const sample = {
      note: `leaked ${knownSecret}`,
      auth: "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abcdef123456",
      openai: "sk-1234567890abcdefghijklmnop",
      github: "ghp_1234567890abcdefghijklmnopqrstuvwxyz",
      OH_MY_CURSOR_API_TOKEN: "should-be-dropped",
      nested: {
        pem: "-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----",
      },
    };
    const safe = redactSnapshot(sample, [knownSecret]);
    const serialized = JSON.stringify(safe);
    expect(serialized).not.toContain(knownSecret);
    expect(serialized).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(serialized).not.toContain("sk-1234567890");
    expect(serialized).not.toContain("ghp_1234567890");
    expect(serialized).not.toContain("should-be-dropped");
    expect(serialized).not.toContain("BEGIN PRIVATE KEY");
    expect(serialized).toContain("[redacted]");
    expect(serialized).toContain("[redacted-private-key]");
  });

  it("composerStore enforces revision lock, seq dedupe, and human_active window", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omc-comp-"));
    try {
      const store = composerStore(dir);
      const sid = crypto.randomUUID();
      const first = store.append(sid, { text: "hello", seq: 1, actor: "api" });
      expect(first.composer.draft).toBe("hello");
      expect(first.composer.revision).toBe(1);

      // Duplicate seq should be skipped idempotently.
      const dup = store.append(sid, { text: "hello", seq: 1, actor: "api" });
      expect(dup.skippedSeq).toBe(true);
      expect(dup.composer.draft).toBe("hello");

      // Out-of-date revision returns conflict.
      expect(() => store.append(sid, { text: "!", seq: 2, expectedRevision: 0, actor: "api" })).toThrow(
        ComposerConflictError,
      );

      // Human typing activates protection window.
      store.patch(sid, { draft: "human edit", actor: "web", humanTyping: true });
      let caught: ComposerConflictError | null = null;
      try {
        store.patch(sid, { draft: "api overwrite", actor: "api" });
      } catch (error) {
        caught = error as ComposerConflictError;
      }
      expect(caught?.code).toBe("human_active");

      // force: true overrides when explicitly requested.
      const forced = store.patch(sid, { draft: "forced", actor: "api", force: true });
      expect(forced.composer.draft).toBe("forced");
      store.flushAll();
      store.remove(sid);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("shareStore handles token format, TTL expiry, single revoke, and revokeAll", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omc-share-"));
    try {
      const store = shareStore(dir);
      const perm = store.issue({ artifactId: "a1", runId: "r1", kind: "summary", ttl: "permanent" });
      expect(isShareToken(perm.token)).toBe(true);
      expect(perm.expiresAt).toBeUndefined();
      expect(store.resolve(perm.token)?.artifactId).toBe("a1");

      const expiring = store.issue({ artifactId: "a2", runId: "r1", kind: "log", ttl: "7d" });
      expect(expiring.expiresAt).toBeTruthy();

      expect(store.revokeByArtifact("a1")).toBe(1);
      expect(store.resolve(perm.token)).toBeNull();
      expect(store.resolve(expiring.token)).not.toBeNull();

      expect(store.revokeAll()).toBe(1);
      expect(store.resolve(expiring.token)).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("webhook validates allowlist, signs payload with HMAC-SHA256, and retries up to 3 attempts", async () => {
    delete process.env.OH_MY_CURSOR_CALLBACK_ALLOWLIST;
    expect(validateCallbackUrl("https://hooks.example.com/cb").ok).toBe(false);

    process.env.OH_MY_CURSOR_CALLBACK_ALLOWLIST = "hooks.example.com";
    expect(validateCallbackUrl("https://evil.example.com/cb").ok).toBe(false);
    expect(validateCallbackUrl("http://169.254.169.254/latest/meta-data").ok).toBe(false);
    expect(validateCallbackUrl("https://hooks.example.com/cb").ok).toBe(true);

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("err", { status: 502 }))
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));

    const delivery = await deliverWebhook({
      url: "https://hooks.example.com/cb",
      event: "run.completed",
      payload: { runId: "r-1" },
      secret: "whsec_test",
      fetchImpl: fetchMock,
      delaysMs: [0, 0, 0],
    });
    expect(delivery.status).toBe("delivered");
    expect(delivery.attempts).toBe(2);
    const callInit = fetchMock.mock.calls[0]?.[1];
    expect(callInit?.redirect).toBe("error");
    const sig = (callInit?.headers as Record<string, string>)["x-omc-signature"];
    expect(sig).toBe(signWebhookPayload(String(callInit?.body), "whsec_test"));
  });
});

describe("v3.0.0 /api/v1 & /api/public integration", () => {
  it("enforces bearer token when OH_MY_CURSOR_API_TOKEN is set while keeping defaults accurate", async () => {
    process.env.OH_MY_CURSOR_API_TOKEN = "top-secret-token";
    const port = await bootApp();

    const unauth = await fetch(`http://127.0.0.1:${port}/api/v1/collab-config`);
    expect(unauth.status).toBe(401);

    const browserSameOrigin = await fetch(`http://127.0.0.1:${port}/api/v1/collab-config`, {
      headers: { Origin: `http://127.0.0.1:${port}` },
    });
    expect(browserSameOrigin.status).toBe(200);

    const authHeaders = { Authorization: "Bearer top-secret-token" };
    const health = (await fetch(`http://127.0.0.1:${port}/api/v1/health`, { headers: authHeaders }).then((r) =>
      r.json(),
    )) as { authMode: string; tokenEnabled: boolean };
    expect(health.authMode).toBe("loopback+bearer");
    expect(health.tokenEnabled).toBe(true);

    const cfg = (await fetch(`http://127.0.0.1:${port}/api/v1/collab-config`, { headers: authHeaders }).then((r) =>
      r.json(),
    )) as ShellCollabConfig;
    expect(cfg.followFocus).toBe(true);
    expect(cfg.autoShare).toBe(true);
    expect(cfg.shareTtl).toBe("permanent");
  });

  it("streams composer typing over /ws/shell, deduplicates send idempotency, auto-issues shares, and revokes", async () => {
    process.env.FIXTURE_MODE = "echo";
    process.env.OH_MY_CURSOR_CALLBACK_ALLOWLIST = "hooks.example.com";
    const webhookSpy = vi.fn<typeof fetch>().mockResolvedValue(new Response("ok", { status: 200 }));
    const port = await bootApp({ webhookFetchImpl: webhookSpy, webhookDelaysMs: [0] });

    const frames: ShellWsFrame[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/shell`);
    await new Promise<void>((resolve, reject) => {
      ws.on("open", () => resolve());
      ws.on("error", reject);
    });
    ws.on("message", (raw) => {
      frames.push(JSON.parse(String(raw)) as ShellWsFrame);
    });

    const created = (await fetch(`http://127.0.0.1:${port}/api/v1/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "v3 测试会话", focus: true }),
    }).then((r) => r.json())) as { id: string };

    const typed = await fetch(`http://127.0.0.1:${port}/api/v1/sessions/${created.id}/composer/type`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "你好", delayMs: 10, chunkSize: 1 }),
    });
    expect(typed.status).toBe(202);
    await new Promise((resolve) => setTimeout(resolve, 60));

    const sendBody = JSON.stringify({
      idempotencyKey: "req-1",
      callbackUrl: "https://hooks.example.com/done",
      externalRef: "ticket-42",
    });
    const firstSend = await fetch(`http://127.0.0.1:${port}/api/v1/sessions/${created.id}/composer/send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: sendBody,
    });
    expect(firstSend.status).toBe(202);
    const firstRun = (await firstSend.json()) as RunDetailResponse;

    const dupSend = await fetch(`http://127.0.0.1:${port}/api/v1/sessions/${created.id}/composer/send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: sendBody,
    });
    expect(dupSend.status).toBe(200);
    const dupRun = (await dupSend.json()) as RunDetailResponse & { reused: boolean };
    expect(dupRun.reused).toBe(true);
    expect(dupRun.id).toBe(firstRun.id);

    const finished = await waitForRunEnd(port, firstRun.id);
    expect(finished.state).toBe("completed");
    expect(finished.artifacts.length).toBeGreaterThanOrEqual(3);
    expect(finished.shareLinks?.summary).toContain("/s/shr_");

    const summaryArt = finished.artifacts.find((item) => item.kind === "summary");
    expect(summaryArt?.share?.token).toBeTruthy();

    const publicRes = await fetch(`http://127.0.0.1:${port}/api/public/share/${summaryArt!.share!.token}`);
    expect(publicRes.status).toBe(200);
    const publicJson = (await publicRes.json()) as { kind: string };
    expect(publicJson.kind).toBe("summary");

    // Revoke single artifact share -> 404.
    const revokeOne = await fetch(`http://127.0.0.1:${port}/api/v1/artifacts/${summaryArt!.id}/share`, {
      method: "DELETE",
    });
    expect(revokeOne.status).toBe(200);
    const afterRevoke = await fetch(`http://127.0.0.1:${port}/api/public/share/${summaryArt!.share!.token}`);
    expect(afterRevoke.status).toBe(404);

    // Revoke all remaining shares -> 404.
    const revokeAllRes = (await fetch(`http://127.0.0.1:${port}/api/v1/shares/revoke-all`, {
      method: "POST",
    }).then((r) => r.json())) as { revoked: number };
    expect(revokeAllRes.revoked).toBeGreaterThanOrEqual(1);

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(webhookSpy).toHaveBeenCalledTimes(1);
    expect(frames.some((f) => f.type === "session.created")).toBe(true);
    expect(frames.some((f) => f.type === "session.focus")).toBe(true);
    expect(frames.some((f) => f.type === "composer.updated")).toBe(true);
    expect(frames.some((f) => f.type === "run.updated")).toBe(true);
    ws.close();
  });

  it("supports plan input_required -> approve and cancel actor attribution", async () => {
    process.env.FIXTURE_MODE = "echo";
    const port = await bootApp();

    const created = (await fetch(`http://127.0.0.1:${port}/api/v1/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "计划审批" }),
    }).then((r) => r.json())) as { id: string };

    const planRun = (await fetch(`http://127.0.0.1:${port}/api/v1/sessions/${created.id}/composer/send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ overrideText: "制定重构步骤", mode: "plan" }),
    }).then((r) => r.json())) as RunDetailResponse;

    const waiting = await waitForRunEnd(port, planRun.id);
    expect(waiting.state).toBe("input_required");
    expect(waiting.shareLinks?.plan).toContain("/s/shr_");

    const approved = (await fetch(`http://127.0.0.1:${port}/api/v1/runs/${waiting.id}/approve`, {
      method: "POST",
    }).then((r) => r.json())) as { execution: RunDetailResponse };
    const executed = await waitForRunEnd(port, approved.execution.id);
    expect(executed.state).toBe("completed");

    // Verify cancel actor attribution on a held run.
    process.env.FIXTURE_MODE = "hold";
    const holdRun = (await fetch(`http://127.0.0.1:${port}/api/v1/sessions/${created.id}/composer/send`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ overrideText: "挂起测试", mode: "agent" }),
    }).then((r) => r.json())) as RunDetailResponse;

    const stopRes = await fetch(`http://127.0.0.1:${port}/api/sessions/${created.id}/stop`, { method: "POST" });
    expect(stopRes.status).toBe(200);
    const canceled = await waitForRunEnd(port, holdRun.id);
    expect(canceled.state).toBe("canceled");
    expect(canceled.canceledBy).toBe("web");
  });
});
