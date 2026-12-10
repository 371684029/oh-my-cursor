import { createServer, type Server } from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { QuotaClaimResponse, QuotasOverviewResponse } from "@oh-my-cursor/protocol";
import { createApp, type RunningApp } from "./app.js";

let home = "";
let dshHome = "";
let running: RunningApp | null = null;
let hub: Server | null = null;
const previousDshHome = process.env.DSH_HOME;
const previousDshPort = process.env.DSH_PORT;

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
  });
}

async function startHub(
  onBody: (body: { payload?: { method?: string; payload?: { provider?: string; locked?: boolean } } }) => unknown,
): Promise<void> {
  hub = createServer((req, res) => {
    if (req.url !== "/api/jet-hub") {
      res.writeHead(404);
      res.end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString()) as {
        payload?: { method?: string; payload?: { provider?: string; locked?: boolean } };
      };
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ type: "server-response", result: onBody(body) }));
    });
  });
  process.env.DSH_PORT = String(await listen(hub));
}

function seedAccounts(providers: Record<string, unknown>): void {
  const dir = path.join(dshHome, "jet-hub");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "accounts.json"), `${JSON.stringify({ providers })}\n`);
}

async function boot(): Promise<number> {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "omc-quotas-home-"));
  dshHome = fs.mkdtempSync(path.join(os.tmpdir(), "omc-dsh-home-"));
  process.env.DSH_HOME = dshHome;
  running = createApp({ home });
  await new Promise<void>((resolve) => {
    running!.server.listen(0, "127.0.0.1", () => resolve());
  });
  return (running.server.address() as AddressInfo).port;
}

afterEach(async () => {
  await running?.close();
  running = null;
  if (hub) {
    await new Promise<void>((resolve) => hub?.close(() => resolve()));
    hub = null;
  }
  if (previousDshHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = previousDshHome;
  if (previousDshPort === undefined) delete process.env.DSH_PORT;
  else process.env.DSH_PORT = previousDshPort;
  if (home) fs.rmSync(home, { recursive: true, force: true });
  if (dshHome) fs.rmSync(dshHome, { recursive: true, force: true });
  home = "";
  dshHome = "";
});

describe("Quotas & DSH ACP bridge API", () => {
  it("lists all 16 platforms and parses sanitized DSH Jet Hub snapshots without leaking secrets", async () => {
    const port = await boot();
    const jetHubDir = path.join(dshHome, "jet-hub");
    fs.mkdirSync(jetHubDir, { recursive: true });
    const secretToken = "super_secret_dsh_oauth_token_987654321";
    const soonIso = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const midIso = new Date(Date.now() + 10 * 86_400_000).toISOString();

    fs.writeFileSync(
      path.join(jetHubDir, "credits-cache.json"),
      JSON.stringify({
        providers: {
          buddy: {
            accountCount: 2,
            accessToken: secretToken,
            cookie: "session=secret_cookie_value",
            packages: [
              { label: "每日签到包", remaining: 150, deductionEndTime: soonIso },
              { label: "月度包", remaining: 300, deductionEndTime: midIso },
              { label: "永久池", remaining: 1000 },
            ],
          },
          qodercn: {
            accountCount: 1,
            packages: [{ label: "个人资源包", remaining: 1900 }],
          },
        },
      }),
    );

    const res = await fetch(`http://127.0.0.1:${port}/api/quotas`);
    expect(res.status).toBe(200);
    const rawText = await res.text();
    expect(rawText).not.toContain(secretToken);
    expect(rawText).not.toContain("secret_cookie_value");

    const overview = JSON.parse(rawText) as QuotasOverviewResponse;
    expect(overview.summary.dshConnected).toBe(true);
    expect(overview.summary.totalProviders).toBe(16);
    expect(overview.summary.imminentWarningCount).toBe(1);

    const buddy = overview.providers.find((item) => item.id === "buddy");
    expect(buddy?.connectionSource).toBe("dsh_bridge");
    expect(buddy?.accountCount).toBe(2);
    expect(buddy?.buckets?.imminent).toBe(150);
    expect(buddy?.buckets?.shortTerm).toBe(300);
    expect(buddy?.buckets?.permanent).toBe(1000);
    expect(buddy?.buckets?.total).toBe(1450);

    const qoder = overview.providers.find((item) => item.id === "qoder");
    expect(qoder?.connectionSource).toBe("dsh_bridge");
    expect(qoder?.buckets?.total).toBe(1900);

    const dsh = overview.providers.find((item) => item.id === "dsh");
    expect(dsh?.buckets?.total).toBe(3350);
    expect(overview.providers.find((item) => item.id === "codearts")?.checkin.status).toBe("unlinked");
  });

  it("reads balances from jet-hub/cache/balance-readings.json", async () => {
    const port = await boot();
    const cacheDir = path.join(dshHome, "jet-hub", "cache");
    fs.mkdirSync(cacheDir, { recursive: true });
    const soonIso = new Date(Date.now() + 2 * 86_400_000).toISOString();
    fs.writeFileSync(
      path.join(cacheDir, "balance-readings.json"),
      JSON.stringify({
        version: 1,
        at: Date.now(),
        readings: {
          "buddy:acc-1": { at: Date.now(), reading: { name: "每日签到包", remaining: 80, expiredTime: soonIso } },
        },
      }),
    );
    const overview = (await fetch(`http://127.0.0.1:${port}/api/quotas`).then((res) => res.json())) as QuotasOverviewResponse;
    const buddy = overview.providers.find((item) => item.id === "buddy");
    expect(buddy?.accountCount).toBe(1);
    expect(buddy?.buckets?.total).toBe(80);
    expect(buddy?.checkin.status).toBe("claimable");
    expect(overview.providers.find((item) => item.id === "codearts")?.checkin.status).toBe("unlinked");
    expect(overview.summary.claimableCount).toBe(1);
  });

  it("executes sequential batch claim, skips captcha-excluded zcode, and persists claimed state", async () => {
    const port = await boot();
    seedAccounts({ buddy: { accountCount: 1 }, zcode: { accountCount: 1 } });
    const providers: string[] = [];
    await startHub((body) => {
      providers.push(body.payload?.payload?.provider ?? "");
      return {
        ok: true,
        value: { results: [{ outcome: { kind: "claimed", message: "已领取 10" } }] },
      };
    });

    const first = (await fetch(`http://127.0.0.1:${port}/api/quotas/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ all: true }),
    }).then((r) => r.json())) as QuotaClaimResponse;

    expect(providers).toEqual(["buddy"]);
    expect(first.results.some((r) => r.providerId === "buddy" && r.outcome === "claimed")).toBe(true);
    expect(first.results.some((r) => r.providerId === "zcode" && r.outcome === "skipped_manual")).toBe(true);
    expect(first.overview.summary.autoClaimableCount).toBe(0);
    expect(first.overview.summary.manualClaimableCount).toBe(1);

    // Repeating claim in the same cycle returns already_claimed idempotently.
    const second = (await fetch(`http://127.0.0.1:${port}/api/quotas/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ providerId: "buddy" }),
    }).then((r) => r.json())) as QuotaClaimResponse;

    expect(second.results[0]).toMatchObject({ providerId: "buddy", outcome: "already_claimed" });

    // Manually mark zcode claimed today and verify claimableCount reaches 0.
    const markRes = await fetch(`http://127.0.0.1:${port}/api/quotas/zcode/prefs`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ markClaimedToday: true }),
    });
    expect(markRes.status).toBe(200);
    const marked = (await markRes.json()) as QuotasOverviewResponse;
    expect(marked.summary.claimableCount).toBe(0);
  });

  it("does not record a claim when Jet Hub refuses or is not running", async () => {
    const port = await boot();
    seedAccounts({ buddy: { accountCount: 1 } });
    await startHub(() => ({ ok: false, error: { message: "领取失败" } }));
    const refused = (await fetch(`http://127.0.0.1:${port}/api/quotas/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ providerId: "buddy" }),
    }).then((res) => res.json())) as QuotaClaimResponse;
    expect(refused.results[0]).toMatchObject({ providerId: "buddy", outcome: "failed", message: "领取失败" });

    await new Promise<void>((resolve) => hub?.close(() => resolve()));
    hub = null;
    const closed = createServer();
    const closedPort = await listen(closed);
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    process.env.DSH_PORT = String(closedPort);
    const offline = (await fetch(`http://127.0.0.1:${port}/api/quotas/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ providerId: "buddy" }),
    }).then((res) => res.json())) as QuotaClaimResponse;
    expect(offline.results[0]?.outcome).toBe("failed");
    expect(offline.results[0]?.message).toContain("连不上本机 DSH");

    const quotaFile = path.join(home, "quotas.json");
    if (fs.existsSync(quotaFile)) {
      const saved = JSON.parse(fs.readFileSync(quotaFile, "utf8")) as {
        providers?: Record<string, { lastClaimedAt?: string }>;
      };
      expect(saved.providers?.buddy?.lastClaimedAt).toBeUndefined();
    }
  });

  it("enforces permanentLock capability boundaries and supports switching active ACP agent to dsh", async () => {
    const port = await boot();
    await startHub((body) => {
      if (body.payload?.method === "credits.permanentLock") {
        return { ok: true, value: { locked: Boolean(body.payload.payload?.locked) } };
      }
      return { ok: false, error: { message: "不是锁定" } };
    });

    // CodeArts has no permanent pool -> must reject permanentLockEnabled with 400.
    const badLock = await fetch(`http://127.0.0.1:${port}/api/quotas/codearts/prefs`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ permanentLockEnabled: true }),
    });
    expect(badLock.status).toBe(400);

    // CodeBuddy supports permanentLock -> succeeds.
    const okLock = await fetch(`http://127.0.0.1:${port}/api/quotas/buddy/prefs`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ permanentLockEnabled: true }),
    });
    expect(okLock.status).toBe(200);
    const updated = (await okLock.json()) as QuotasOverviewResponse;
    expect(updated.providers.find((p) => p.id === "buddy")?.prefs.permanentLockEnabled).toBe(true);

    // Switching active agent to dsh works even before workspaceRoot is configured.
    const switched = await fetch(`http://127.0.0.1:${port}/api/config/agent`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ agentId: "dsh" }),
    });
    expect(switched.status).toBe(200);
    const config = (await switched.json()) as { agentId: string };
    expect(config.agentId).toBe("dsh");
  });

  it("reads login expiry from state.json accounts without returning secrets", async () => {
    const port = await boot();
    const jetHubDir = path.join(dshHome, "jet-hub");
    fs.mkdirSync(jetHubDir, { recursive: true });
    const secret = "credential-ref-must-not-leak";
    const future = Date.now() + 5 * 86_400_000;
    const past = Date.now() - 86_400_000;
    fs.writeFileSync(
      path.join(jetHubDir, "state.json"),
      JSON.stringify({
        accounts: [
          {
            id: "buddy-1",
            provider: "buddy",
            enabled: true,
            refreshable: true,
            expiresAt: String(future),
            credentialRef: secret,
            accessToken: secret,
          },
          {
            id: "buddy-disabled",
            provider: "buddy",
            enabled: false,
            expiresAt: past,
            credentialRef: secret,
          },
          {
            id: "zcode-1",
            provider: "zcode",
            enabled: true,
            refreshable: false,
            expiresAt: future,
            cookie: secret,
          },
          {
            id: "workbuddy-1",
            provider: "workbuddy",
            enabled: true,
            refreshable: true,
            expiresAt: past,
          },
        ],
      }),
    );

    const rawText = await fetch(`http://127.0.0.1:${port}/api/quotas`).then((res) => res.text());
    expect(rawText).not.toContain(secret);
    const overview = JSON.parse(rawText) as QuotasOverviewResponse;
    const buddy = overview.providers.find((item) => item.id === "buddy");
    expect(buddy?.accountCount).toBe(1);
    expect(buddy?.login).toMatchObject({ status: "active", renewal: "auto" });
    expect(buddy?.login.expiresAt).toBe(new Date(future).toISOString());
    const zcode = overview.providers.find((item) => item.id === "zcode");
    expect(zcode?.login).toMatchObject({ status: "active", renewal: "manual" });
    const workbuddy = overview.providers.find((item) => item.id === "workbuddy");
    expect(workbuddy?.login.status).toBe("expired");
    expect(workbuddy?.login.renewal).toBe("auto");
    expect(overview.providers.find((item) => item.id === "codearts")?.login.status).toBe("none");
  });
});
