import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AgentId, ChatMode, ControlActor, RunRecord, RunState, RunSummary } from "@oh-my-cursor/protocol";
import { isSessionId, writeFileAtomic } from "./store.js";

function toSummary(run: RunRecord): RunSummary {
  return {
    id: run.id,
    sessionId: run.sessionId,
    state: run.state,
    source: run.source,
    canceledBy: run.canceledBy,
    externalRef: run.externalRef,
    headline: run.summary?.headline || run.input.prompt.replace(/\s+/g, " ").trim().slice(0, 60) || "未命名任务",
    changedFilesCount: run.summary?.changedFilesCount ?? 0,
    planId: run.summary?.planId,
    createdAt: run.timing.createdAt,
    updatedAt: run.timing.updatedAt,
    finishedAt: run.timing.finishedAt,
  };
}

interface RunsIndexFile {
  items: RunSummary[];
  idempotency: Record<string, string>;
}

function idempKey(sessionId: string, key: string): string {
  return `${sessionId}::${key}`;
}

export function runStore(home: string) {
  const dir = path.join(home, "runs");
  const indexFile = path.join(home, "runs-index.json");
  const cache = new Map<string, RunRecord>();
  const summaries = new Map<string, RunSummary>();
  const idempotency = new Map<string, string>();
  let loaded = false;

  const fileOf = (id: string) => path.join(dir, `${id}.json`);

  function ensureIndex(): void {
    if (loaded) return;
    loaded = true;
    try {
      const parsed = JSON.parse(fs.readFileSync(indexFile, "utf8")) as Partial<RunsIndexFile>;
      if (Array.isArray(parsed.items)) {
        for (const item of parsed.items) {
          if (item?.id) summaries.set(item.id, item);
        }
      }
      if (parsed.idempotency && typeof parsed.idempotency === "object") {
        for (const [k, v] of Object.entries(parsed.idempotency)) {
          if (typeof v === "string") idempotency.set(k, v);
        }
      }
      return;
    } catch {
      // Rebuild index from directory if missing.
    }
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith(".json")) continue;
      const run = readFromDisk(name.slice(0, -5));
      if (!run) continue;
      summaries.set(run.id, toSummary(run));
      if (run.idempotencyKey) idempotency.set(idempKey(run.sessionId, run.idempotencyKey), run.id);
    }
    persistIndex();
  }

  function persistIndex(): void {
    const items = [...summaries.values()].sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || b.updatedAt.localeCompare(a.updatedAt),
    );
    const idempObj: Record<string, string> = {};
    for (const [k, v] of idempotency.entries()) idempObj[k] = v;
    writeFileAtomic(indexFile, `${JSON.stringify({ items, idempotency: idempObj }, null, 2)}\n`, 0o600);
  }

  function readFromDisk(id: string): RunRecord | null {
    if (!isSessionId(id)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(fileOf(id), "utf8")) as RunRecord;
      if (!parsed || parsed.id !== id) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  return {
    create(input: {
      sessionId: string;
      source: ControlActor;
      idempotencyKey?: string;
      externalRef?: string;
      callbackUrl?: string;
      prompt: string;
      mode: ChatMode;
      agentId: AgentId;
      model: string;
      attachmentIds: string[];
      includeWorkspaceDiff?: boolean;
      autoShare?: boolean;
    }): RunRecord {
      ensureIndex();
      const now = new Date().toISOString();
      const run: RunRecord = {
        id: crypto.randomUUID(),
        sessionId: input.sessionId,
        state: "submitted",
        source: input.source,
        idempotencyKey: input.idempotencyKey,
        externalRef: input.externalRef,
        callbackUrl: input.callbackUrl,
        input: {
          prompt: input.prompt,
          mode: input.mode,
          agentId: input.agentId,
          model: input.model,
          attachmentIds: input.attachmentIds,
          includeWorkspaceDiff: input.includeWorkspaceDiff,
          autoShare: input.autoShare,
        },
        timing: {
          createdAt: now,
          updatedAt: now,
        },
        artifactIds: {},
        webhooks: [],
      };
      this.write(run);
      return run;
    },

    findByIdempotency(sessionId: string, key: string): RunRecord | null {
      ensureIndex();
      const id = idempotency.get(idempKey(sessionId, key));
      return id ? this.read(id) : null;
    },

    read(id: string): RunRecord | null {
      if (!isSessionId(id)) return null;
      ensureIndex();
      const cached = cache.get(id);
      if (cached) return cached;
      const disk = readFromDisk(id);
      if (disk) cache.set(id, disk);
      return disk;
    },

    write(run: RunRecord): void {
      ensureIndex();
      run.timing.updatedAt = new Date().toISOString();
      cache.set(run.id, run);
      summaries.set(run.id, toSummary(run));
      if (run.idempotencyKey) {
        idempotency.set(idempKey(run.sessionId, run.idempotencyKey), run.id);
      }
      writeFileAtomic(fileOf(run.id), `${JSON.stringify(run, null, 2)}\n`, 0o600);
      persistIndex();
    },

    list(filter?: { sessionId?: string; state?: RunState; externalRef?: string; limit?: number }): RunSummary[] {
      ensureIndex();
      const limit = Math.min(200, Math.max(1, filter?.limit ?? 50));
      return [...summaries.values()]
        .filter((item) => !filter?.sessionId || item.sessionId === filter.sessionId)
        .filter((item) => !filter?.state || item.state === filter.state)
        .filter((item) => !filter?.externalRef || item.externalRef === filter.externalRef)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit);
    },

    activeForSession(sessionId: string): RunRecord | null {
      ensureIndex();
      const hit = [...summaries.values()].find(
        (item) => item.sessionId === sessionId && (item.state === "submitted" || item.state === "working"),
      );
      return hit ? this.read(hit.id) : null;
    },

    keepRunIds(maxRuns: number): Set<string> {
      ensureIndex();
      const sorted = [...summaries.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      return new Set(sorted.slice(0, Math.max(10, maxRuns)).map((item) => item.id));
    },

    recoverRunning(): number {
      ensureIndex();
      let recovered = 0;
      const now = new Date().toISOString();
      for (const summary of [...summaries.values()]) {
        if (summary.state !== "submitted" && summary.state !== "working") continue;
        const full = this.read(summary.id);
        if (!full) continue;
        full.state = "failed";
        full.timing.finishedAt = now;
        full.summary = {
          headline: full.summary?.headline || "网关重启中断",
          text: full.summary?.text || "网关重启时任务未完成，已自动标记为失败。",
          changedFilesCount: full.summary?.changedFilesCount ?? 0,
          planId: full.summary?.planId,
          errorMessage: "网关重启中断",
        };
        this.write(full);
        recovered += 1;
      }
      return recovered;
    },
  };
}
