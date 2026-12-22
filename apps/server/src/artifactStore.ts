import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ArtifactKind, ArtifactRecord } from "@oh-my-cursor/protocol";
import { redactSnapshot } from "./redact.js";
import { isSessionId, writeFileAtomic } from "./store.js";

const MAX_ARTIFACT_BYTES = 2 * 1024 * 1024;
const MAX_LOG_ENTRIES = 2000;

export function artifactStore(home: string) {
  const dir = path.join(home, "artifacts");
  const fileOf = (id: string) => path.join(dir, `${id}.json`);

  return {
    create(
      input: {
        runId: string;
        sessionId: string;
        kind: ArtifactKind;
        title: string;
        payload: ArtifactRecord["payload"];
        truncated?: boolean;
      },
      secrets: readonly string[],
    ): ArtifactRecord {
      let safePayload = redactSnapshot(input.payload, secrets);
      let truncated = Boolean(input.truncated);
      if (input.kind === "log" && "entries" in safePayload && Array.isArray(safePayload.entries)) {
        if (safePayload.entries.length > MAX_LOG_ENTRIES) {
          safePayload = { entries: safePayload.entries.slice(-MAX_LOG_ENTRIES) };
          truncated = true;
        }
      }
      let record: ArtifactRecord = {
        id: crypto.randomUUID(),
        runId: input.runId,
        sessionId: input.sessionId,
        kind: input.kind,
        title: redactSnapshot(input.title, secrets),
        createdAt: new Date().toISOString(),
        truncated: truncated || undefined,
        payload: safePayload,
      };
      let serialized = `${JSON.stringify(record, null, 2)}\n`;
      if (Buffer.byteLength(serialized, "utf8") > MAX_ARTIFACT_BYTES) {
        if (input.kind === "log" && "entries" in safePayload && Array.isArray(safePayload.entries)) {
          const half = Math.max(1, Math.floor(safePayload.entries.length / 4));
          record = { ...record, truncated: true, payload: { entries: safePayload.entries.slice(-half) } };
        } else if (input.kind === "diff" && "files" in safePayload && Array.isArray(safePayload.files)) {
          record = {
            ...record,
            truncated: true,
            payload: {
              ...safePayload,
              files: safePayload.files.map((file) => ({ ...file, lines: file.lines.slice(0, 120), truncated: true })),
              workspaceFiles: undefined,
            },
          };
        } else if (input.kind === "plan" && "body" in safePayload && typeof safePayload.body === "string") {
          record = {
            ...record,
            truncated: true,
            payload: { ...safePayload, body: safePayload.body.slice(0, 200_000) },
          };
        } else if (input.kind === "summary" && "text" in safePayload && typeof safePayload.text === "string") {
          record = {
            ...record,
            truncated: true,
            payload: { ...safePayload, text: safePayload.text.slice(0, 200_000) },
          };
        }
        serialized = `${JSON.stringify(record, null, 2)}\n`;
      }
      writeFileAtomic(fileOf(record.id), serialized, 0o600);
      return record;
    },

    read(id: string): ArtifactRecord | null {
      if (!isSessionId(id)) return null;
      try {
        const parsed = JSON.parse(fs.readFileSync(fileOf(id), "utf8")) as ArtifactRecord;
        if (!parsed || parsed.id !== id) return null;
        return parsed;
      } catch {
        return null;
      }
    },

    pruneExcept(keepRunIds: Set<string>): number {
      if (!fs.existsSync(dir)) return 0;
      let removed = 0;
      for (const name of fs.readdirSync(dir)) {
        if (!name.endsWith(".json")) continue;
        const id = name.slice(0, -5);
        const record = this.read(id);
        if (!record) continue;
        if (keepRunIds.has(record.runId)) continue;
        try {
          fs.rmSync(fileOf(id), { force: true });
          removed += 1;
        } catch {
          // Ignore cleanup errors.
        }
      }
      return removed;
    },
  };
}
