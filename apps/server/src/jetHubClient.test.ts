import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { callJetHub, jetHubOrigin } from "./jetHubClient.js";

let server: Server | null = null;
const previousPort = process.env.DSH_PORT;

function listen(target: Server): Promise<number> {
  return new Promise((resolve) => {
    target.listen(0, "127.0.0.1", () => resolve((target.address() as AddressInfo).port));
  });
}

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = null;
  }
  if (previousPort === undefined) delete process.env.DSH_PORT;
  else process.env.DSH_PORT = previousPort;
});

describe("callJetHub", () => {
  it("posts credits.claimAll to the loopback Jet Hub route", async () => {
    let seen: { url?: string; body?: { type?: string; method?: string; payload?: { method?: string; payload?: { provider?: string } } } } = {};
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        seen = {
          url: req.url ?? "",
          body: JSON.parse(Buffer.concat(chunks).toString()) as typeof seen.body,
        };
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            type: "server-response",
            result: { ok: true, value: { results: [{ outcome: { kind: "claimed", message: "已领取" } }] } },
          }),
        );
      });
    });
    process.env.DSH_PORT = String(await listen(server));
    const result = await callJetHub("credits.claimAll", { provider: "buddy" });
    expect(jetHubOrigin().startsWith("http://127.0.0.1:")).toBe(true);
    expect(seen.url).toBe("/api/jet-hub");
    expect(seen.body).toMatchObject({
      type: "client-request",
      method: "jet-hub",
      payload: { method: "credits.claimAll", payload: { provider: "buddy" } },
    });
    expect(result.ok).toBe(true);
  });

  it("surfaces a plugin refusal and a missing DSH process", async () => {
    server = createServer((_req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ type: "server-response", result: { ok: false, error: { message: "领取失败" } } }));
    });
    process.env.DSH_PORT = String(await listen(server));
    const refused = await callJetHub("credits.claimAll", { provider: "buddy" });
    expect(refused).toMatchObject({ ok: false, error: "领取失败" });

    const port = Number(process.env.DSH_PORT);
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    server = null;
    process.env.DSH_PORT = String(port);
    const offline = await callJetHub("credits.claimAll", { provider: "buddy" });
    expect(offline.ok).toBe(false);
    expect(offline.error).toContain("连不上本机 DSH");
  });

  it("tells the reader to sign in when DSH returns 401", async () => {
    server = createServer((_req, res) => {
      res.writeHead(401);
      res.end("unauthorized");
    });
    process.env.DSH_PORT = String(await listen(server));
    const result = await callJetHub("credits.claimAll", { provider: "buddy" });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("登录");
  });
});
