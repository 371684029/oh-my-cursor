import { execFileSync } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import type { DiffBranchResponse } from "@oh-my-cursor/protocol";
import { createApp, type RunningApp } from "./app.js";
import { normalizeGitRelPath } from "./gitDiff.js";
import { clampTerminalSize } from "./ptyManager.js";

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const task = cleanups.pop();
    if (task) await task();
  }
});

async function startServer(options: { disablePty?: boolean } = {}): Promise<{
  app: RunningApp;
  port: number;
  home: string;
  workspace: string;
}> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "omc-v11-home-"));
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "omc-v11-ws-"));
  fs.mkdirSync(path.join(workspace, "sub"), { recursive: true });

  const app = createApp({ home, disablePty: options.disablePty });
  await new Promise<void>((resolve) => app.server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = app.server.address() as AddressInfo;

  cleanups.push(async () => {
    await app.close();
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  await fetch(`http://127.0.0.1:${port}/api/config`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspaceRoot: workspace }),
  });

  return { app, port, home, workspace };
}

function initGitWorkspace(workspace: string): void {
  execFileSync("git", ["init", "-b", "main"], { cwd: workspace });
  execFileSync("git", ["config", "user.email", "dev@example.com"], { cwd: workspace });
  execFileSync("git", ["config", "user.name", "Dev"], { cwd: workspace });
  fs.writeFileSync(path.join(workspace, "a.txt"), "line1\nline2\n");
  execFileSync("git", ["add", "a.txt"], { cwd: workspace });
  execFileSync("git", ["commit", "-m", "initial commit"], { cwd: workspace });
}

describe("1.1.0 interactive PTY terminal & actionable Diff", () => {
  it("clamps terminal size and validates git relative paths strictly", () => {
    expect(clampTerminalSize(5, 999)).toEqual({ cols: 20, rows: 120 });
    expect(clampTerminalSize(undefined, undefined)).toEqual({ cols: 100, rows: 30 });

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "omc-path-"));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    expect(normalizeGitRelPath(dir, "src/index.ts")).toBe("src/index.ts");
    expect(() => normalizeGitRelPath(dir, "../secret.txt")).toThrow();
    expect(() => normalizeGitRelPath(dir, "-rf")).toThrow();
    expect(() => normalizeGitRelPath(dir, "/etc/passwd")).toThrow();
    expect(() => normalizeGitRelPath(dir, ".git/config")).toThrow();
  });

  it("runs a persistent interactive PTY shell over /ws/terminal with resize and Ctrl+C stop", async () => {
    const { port, workspace } = await startServer();
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/terminal`);
    let output = "";
    let readyMode = "";

    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => {
        ws.send(JSON.stringify({ type: "open", cols: 90, rows: 24 }));
      });
      ws.once("error", reject);
      ws.on("message", (raw) => {
        const frame = JSON.parse(String(raw)) as { type: string; mode?: string; data?: string };
        if (frame.type === "ready") {
          readyMode = frame.mode ?? "";
          resolve();
        } else if (frame.type === "chunk" && frame.data) {
          output += frame.data;
        }
      });
    });

    expect(readyMode).toBe("pty");

    const waitForText = (needle: string, timeoutMs = 6000) =>
      new Promise<void>((resolve, reject) => {
        const started = Date.now();
        const check = () => {
          if (output.includes(needle)) {
            resolve();
            return;
          }
          if (Date.now() - started > timeoutMs) {
            reject(new Error(`Timed out waiting for "${needle}". Output so far:\n${output}`));
            return;
          }
          setTimeout(check, 40);
        };
        check();
      });

    // Persistent directory across commands
    ws.send(JSON.stringify({ type: "input", data: "cd sub && echo MOVED_OK\n" }));
    await waitForText("MOVED_OK");
    ws.send(JSON.stringify({ type: "input", data: "pwd\n" }));
    await waitForText(path.join(fs.realpathSync(workspace), "sub"));

    // Window resize sync
    ws.send(JSON.stringify({ type: "resize", cols: 112, rows: 36 }));
    await new Promise((r) => setTimeout(r, 120));
    ws.send(JSON.stringify({ type: "input", data: "stty size\n" }));
    await waitForText("36 112");

    // Ctrl+C stops foreground command without killing shell
    ws.send(JSON.stringify({ type: "input", data: "sleep 15\n" }));
    await new Promise((r) => setTimeout(r, 200));
    ws.send(JSON.stringify({ type: "stop" }));
    await new Promise((r) => setTimeout(r, 200));
    ws.send(JSON.stringify({ type: "input", data: "echo SHELL_ALIVE\n" }));
    await waitForText("SHELL_ALIVE");

    ws.close();
  });

  it("falls back cleanly to stream mode when PTY is disabled", async () => {
    const { port } = await startServer({ disablePty: true });
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/terminal`);
    const ready = await new Promise<{ mode?: string; reason?: string }>((resolve, reject) => {
      ws.once("open", () => ws.send(JSON.stringify({ type: "open", cols: 80, rows: 24 })));
      ws.once("error", reject);
      ws.on("message", (raw) => {
        const frame = JSON.parse(String(raw)) as { type: string; mode?: string; reason?: string };
        if (frame.type === "ready") resolve(frame);
      });
    });
    expect(ready.mode).toBe("stream");
    expect(ready.reason).toBeTruthy();
    ws.close();
  });

  it("supports staged/unstaged diff grouping, stage/unstage, discard with confirmation, and commit", async () => {
    const { port, workspace } = await startServer();
    initGitWorkspace(workspace);

    fs.writeFileSync(path.join(workspace, "a.txt"), "line1\nline2-edited\n");
    fs.writeFileSync(path.join(workspace, "new.txt"), "hello world\n");

    const initial = (await fetch(`http://127.0.0.1:${port}/api/diff/branch`).then((r) => r.json())) as DiffBranchResponse;
    expect(initial.hasStaged).toBe(false);
    expect(initial.staged).toEqual([]);
    expect(initial.unstaged?.map((f) => f.path)).toEqual(["a.txt", "new.txt"]);
    expect(initial.unstaged?.find((f) => f.path === "new.txt")?.untracked).toBe(true);

    // Stage single file
    const stageRes = (await fetch(`http://127.0.0.1:${port}/api/diff/stage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ paths: ["a.txt"] }),
    }).then((r) => r.json())) as { ok: boolean; diff: DiffBranchResponse };
    expect(stageRes.ok).toBe(true);
    expect(stageRes.diff.staged?.map((f) => f.path)).toEqual(["a.txt"]);
    expect(stageRes.diff.unstaged?.map((f) => f.path)).toEqual(["new.txt"]);

    // Unstage single file
    const unstageRes = (await fetch(`http://127.0.0.1:${port}/api/diff/unstage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ paths: ["a.txt"] }),
    }).then((r) => r.json())) as { ok: boolean; diff: DiffBranchResponse };
    expect(unstageRes.diff.staged).toEqual([]);
    expect(unstageRes.diff.unstaged?.map((f) => f.path)).toEqual(["a.txt", "new.txt"]);

    // Reject unconfirmed or unsafe discard
    const badConfirm = await fetch(`http://127.0.0.1:${port}/api/diff/discard`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "new.txt", untracked: true }),
    });
    expect(badConfirm.status).toBe(400);

    const badPath = await fetch(`http://127.0.0.1:${port}/api/diff/discard`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "../escape.txt", confirm: true }),
    });
    expect(badPath.status).toBe(400);

    // Discard untracked file
    const discardNew = (await fetch(`http://127.0.0.1:${port}/api/diff/discard`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "new.txt", untracked: true, confirm: true }),
    }).then((r) => r.json())) as { ok: boolean; diff: DiffBranchResponse };
    expect(discardNew.ok).toBe(true);
    expect(fs.existsSync(path.join(workspace, "new.txt"))).toBe(false);

    // Discard tracked file
    const discardTracked = (await fetch(`http://127.0.0.1:${port}/api/diff/discard`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "a.txt", confirm: true }),
    }).then((r) => r.json())) as { ok: boolean; diff: DiffBranchResponse };
    expect(discardTracked.diff.files).toEqual([]);
    expect(fs.readFileSync(path.join(workspace, "a.txt"), "utf8")).toBe("line1\nline2\n");

    // Empty commit fails with 409
    const emptyCommit = await fetch(`http://127.0.0.1:${port}/api/diff/commit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "nothing staged" }),
    });
    expect(emptyCommit.status).toBe(409);

    // Stage all and commit
    fs.writeFileSync(path.join(workspace, "a.txt"), "line1\nline2-committed\n");
    await fetch(`http://127.0.0.1:${port}/api/diff/stage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ all: true }),
    });
    const committed = (await fetch(`http://127.0.0.1:${port}/api/diff/commit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "feat: update a.txt" }),
    }).then((r) => r.json())) as { hash: string; summary: string; diff: DiffBranchResponse };
    expect(committed.hash.length).toBeGreaterThanOrEqual(6);
    expect(committed.summary).toBe("feat: update a.txt");
    expect(committed.diff.files).toEqual([]);
    expect(committed.diff.error).toBeUndefined();
  });

  it("reaps the PTY shell and keeps unlisted secrets out of its environment", async () => {
    const secretName = "OH_MY_CURSOR_PTY_SECRET";
    const previous = process.env[secretName];
    process.env[secretName] = "pty-secret-value";
    try {
      const { port, workspace } = await startServer();
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/terminal`);
      let output = "";
      await new Promise<void>((resolve, reject) => {
        ws.once("open", () => ws.send(JSON.stringify({ type: "open", cols: 80, rows: 24 })));
        ws.once("error", reject);
        ws.on("message", (raw) => {
          const frame = JSON.parse(String(raw)) as { type: string; data?: string };
          if (frame.type === "ready") resolve();
          else if (frame.type === "chunk" && frame.data) output += frame.data;
        });
      });

      const waitFor = async (predicate: () => boolean, label: string) => {
        const started = Date.now();
        while (!predicate()) {
          if (Date.now() - started > 6000) throw new Error(`${label}\n${output}`);
          await new Promise((resolve) => setTimeout(resolve, 40));
        }
      };

      ws.send(JSON.stringify({ type: "input", data: "printf 'SECRET_MARK:%s\\n' \"$OH_MY_CURSOR_PTY_SECRET\"\n" }));
      await waitFor(() => output.includes("SECRET_MARK:"), "等待环境探测输出");
      expect(output).not.toContain("pty-secret-value");

      const pidFile = path.join(workspace, "shell.pid");
      ws.send(JSON.stringify({ type: "input", data: "echo $$ > shell.pid\n" }));
      await waitFor(() => fs.existsSync(pidFile) && fs.readFileSync(pidFile, "utf8").trim().length > 0, "等待 shell pid");
      const pid = Number(fs.readFileSync(pidFile, "utf8").trim());
      expect(Number.isInteger(pid) && pid > 1).toBe(true);
      ws.close();
      await waitFor(() => {
        try {
          process.kill(pid, 0);
          return false;
        } catch {
          return true;
        }
      }, "shell 进程未被回收");
    } finally {
      if (previous === undefined) delete process.env[secretName];
      else process.env[secretName] = previous;
    }
  });
});
