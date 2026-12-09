import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { logStore, sessionStore } from "./store.js";

const homes: string[] = [];

afterEach(() => {
  while (homes.length > 0) {
    const home = homes.pop();
    if (home) fs.rmSync(home, { recursive: true, force: true });
  }
});

function tempHome(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "omc-store-"));
  homes.push(home);
  return home;
}

describe("local file permissions and log index", () => {
  it("writes session files as 0600", () => {
    const home = tempHome();
    const session = sessionStore(home).create();
    expect(session.id).toBeTruthy();
    const name = fs.readdirSync(path.join(home, "sessions"))[0];
    expect(fs.statSync(path.join(home, "sessions", name!)).mode & 0o777).toBe(0o600);
  });

  it("reuses the log index when size and mtime still match", () => {
    const home = tempHome();
    const logs = logStore(home);
    const sessions = sessionStore(home);
    const session = sessions.create();
    logs.append(session.id, {
      time: "2026-12-09T00:00:00.000Z",
      kind: "system",
      summary: "真实摘要",
      raw: {},
    });
    logs.flush();
    const indexPath = path.join(home, "logs-index.json");
    const index = JSON.parse(fs.readFileSync(indexPath, "utf8")) as {
      items: Array<{ id: string; fallbackTitle: string; size: number; mtimeMs: number }>;
    };
    index.items[0]!.fallbackTitle = "索引摘要";
    fs.writeFileSync(indexPath, `${JSON.stringify(index)}\n`);
    const again = logStore(home);
    const listed = again.list(new Map([[session.id, ""]]));
    expect(listed[0]?.title).toBe("索引摘要");
    expect(fs.statSync(path.join(home, "logs", `${session.id}.jsonl`)).mode & 0o777).toBe(0o600);
  });
});
