import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { selectAgentBodySchema } from "@oh-my-cursor/protocol";
import { createApp, type RunningApp } from "./app.js";

const fixture = fileURLToPath(new URL("../../../scripts/fixture-agent.mjs", import.meta.url));
const secret = "cursor_test_key_v23_secret_value";

let home = "";
let workspace = "";
let running: RunningApp | null = null;
const previousKey = process.env.CURSOR_API_KEY;

async function boot(): Promise<number> {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "omc-v23-home-"));
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), "omc-v23-repo-"));
  process.env.CURSOR_API_KEY = secret;
  running = createApp({ home });
  await new Promise<void>((resolve) => {
    running!.server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = running.server.address() as AddressInfo;
  const base = `http://127.0.0.1:${addr.port}`;
  await fetch(`${base}/api/config`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      workspaceRoot: workspace,
      agentId: "grok",
      cursorBin: `${process.execPath} ${fixture}`,
      model: "",
    }),
  });
  return addr.port;
}

afterEach(async () => {
  await running?.close();
  running = null;
  if (previousKey === undefined) delete process.env.CURSOR_API_KEY;
  else process.env.CURSOR_API_KEY = previousKey;
  if (home) fs.rmSync(home, { recursive: true, force: true });
  if (workspace) fs.rmSync(workspace, { recursive: true, force: true });
  home = "";
  workspace = "";
});

describe("2.3.0 hardening", () => {
  it("keeps selectAgentBodySchema exported from protocol", () => {
    expect(selectAgentBodySchema.safeParse({ agentId: "cursor" }).success).toBe(true);
    expect(selectAgentBodySchema.safeParse({ agentId: "unknown" }).success).toBe(false);
  });

  it("rejects concurrent double-send on the same session during async prompt composition", async () => {
    const port = await boot();
    const base = `http://127.0.0.1:${port}`;
    const created = (await fetch(`${base}/api/sessions`, { method: "POST" }).then((r) => r.json())) as { id: string };

    const send = () =>
      fetch(`${base}/api/sessions/${created.id}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "hello", mode: "review", attachmentIds: [] }),
      });

    const [a, b] = await Promise.all([send(), send()]);
    const statuses = [a.status, b.status].sort((x, y) => x - y);
    expect(statuses).toEqual([200, 409]);
  });

  it("rejects invalid sessionId on attachment upload and preserves concurrent upload metadata", async () => {
    const port = await boot();
    const base = `http://127.0.0.1:${port}`;

    const badForm = new FormData();
    badForm.set("file", new Blob(["hi"], { type: "text/plain" }), "a.txt");
    const badRes = await fetch(`${base}/api/sessions/not-a-uuid/attachments`, { method: "POST", body: badForm });
    expect(badRes.status).toBe(404);

    const created = (await fetch(`${base}/api/sessions`, { method: "POST" }).then((r) => r.json())) as { id: string };
    const uploads = await Promise.all(
      ["one.txt", "two.txt", "three.txt"].map(async (name) => {
        const form = new FormData();
        form.set("file", new Blob([`body-${name}`], { type: "text/plain" }), name);
        const res = await fetch(`${base}/api/sessions/${created.id}/attachments`, { method: "POST", body: form });
        expect(res.status).toBe(200);
        return (await res.json()) as { id: string; name: string };
      }),
    );

    const index = JSON.parse(fs.readFileSync(path.join(home, "uploads.json"), "utf8")) as {
      items: Array<{ id: string; name: string }>;
    };
    expect(index.items).toHaveLength(3);
    expect(index.items.map((item) => item.id).sort()).toEqual(uploads.map((item) => item.id).sort());
  });
});
