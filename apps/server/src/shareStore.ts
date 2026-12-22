import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { computeShareExpiry, type ArtifactKind, type ShareRecord, type ShareTtl } from "@oh-my-cursor/protocol";
import { writeFileAtomic } from "./store.js";

const SHARE_TOKEN_RE = /^shr_[A-Za-z0-9_-]{24,64}$/;

export function isShareToken(value: string): boolean {
  return SHARE_TOKEN_RE.test(value);
}

export function shareStore(home: string) {
  const file = path.join(home, "shares.json");
  const cache = new Map<string, ShareRecord>();
  let loaded = false;

  function ensureLoaded(): void {
    if (loaded) return;
    loaded = true;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, ShareRecord>;
      if (parsed && typeof parsed === "object") {
        for (const [token, record] of Object.entries(parsed)) {
          if (record && typeof record.artifactId === "string") {
            cache.set(token, record);
          }
        }
      }
    } catch {
      // No shares file yet.
    }
  }

  function persist(): void {
    const out: Record<string, ShareRecord> = {};
    for (const [token, record] of cache.entries()) {
      out[token] = record;
    }
    writeFileAtomic(file, `${JSON.stringify(out, null, 2)}\n`, 0o600);
  }

  function isActive(record: ShareRecord, nowMs = Date.now()): boolean {
    if (record.revokedAt) return false;
    if (record.expiresAt) {
      const exp = Date.parse(record.expiresAt);
      if (Number.isFinite(exp) && exp <= nowMs) return false;
    }
    return true;
  }

  return {
    issue(input: {
      artifactId: string;
      runId: string;
      kind: ArtifactKind;
      ttl: ShareTtl;
      expiresInSec?: number;
      rotate?: boolean;
    }): ShareRecord {
      ensureLoaded();
      if (!input.rotate) {
        const existing = this.findByArtifact(input.artifactId);
        if (existing) return existing;
      } else {
        this.revokeByArtifact(input.artifactId);
      }
      const token = `shr_${crypto.randomBytes(24).toString("base64url")}`;
      const record: ShareRecord = {
        token,
        artifactId: input.artifactId,
        runId: input.runId,
        kind: input.kind,
        createdAt: new Date().toISOString(),
        expiresAt: computeShareExpiry(input.ttl, Date.now(), input.expiresInSec),
      };
      cache.set(token, record);
      persist();
      return record;
    },

    findByArtifact(artifactId: string): ShareRecord | null {
      ensureLoaded();
      const nowMs = Date.now();
      for (const record of cache.values()) {
        if (record.artifactId === artifactId && isActive(record, nowMs)) return record;
      }
      return null;
    },

    resolve(token: string): ShareRecord | null {
      if (!isShareToken(token)) return null;
      ensureLoaded();
      const record = cache.get(token);
      if (!record || !isActive(record)) return null;
      return record;
    },

    revokeByArtifact(artifactId: string): number {
      ensureLoaded();
      const now = new Date().toISOString();
      let count = 0;
      for (const [token, record] of cache.entries()) {
        if (record.artifactId === artifactId && !record.revokedAt) {
          cache.set(token, { ...record, revokedAt: now });
          count += 1;
        }
      }
      if (count > 0) persist();
      return count;
    },

    revokeAll(): number {
      ensureLoaded();
      let count = 0;
      const now = new Date().toISOString();
      for (const [token, record] of cache.entries()) {
        if (!record.revokedAt) {
          cache.set(token, { ...record, revokedAt: now });
          count += 1;
        }
      }
      if (count > 0) persist();
      return count;
    },

    pruneExceptRuns(keepRunIds: Set<string>): number {
      ensureLoaded();
      let removed = 0;
      for (const [token, record] of [...cache.entries()]) {
        if (!keepRunIds.has(record.runId)) {
          cache.delete(token);
          removed += 1;
        }
      }
      if (removed > 0) persist();
      return removed;
    },
  };
}
