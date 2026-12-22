import path from "node:path";
import { readJsonSafe } from "./quotaSnapshot.js";
import { writeFileAtomic } from "./store.js";

export interface StoredProviderState {
  includeInAutoClaim?: boolean;
  permanentLockEnabled?: boolean;
  manualClaimedAt?: string | null;
  lastClaimedAt?: string | null;
  lastMessage?: string;
}

export interface StoredQuotaFile {
  dshHome?: string;
  providers: Record<string, StoredProviderState>;
}

export function quotaStore(home: string) {
  const file = path.join(home, "quotas.json");
  return {
    read(): StoredQuotaFile {
      const parsed = readJsonSafe(file);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { providers: {} };
      }
      const rec = parsed as Partial<StoredQuotaFile>;
      return {
        dshHome: typeof rec.dshHome === "string" ? rec.dshHome : "",
        providers: rec.providers && typeof rec.providers === "object" && !Array.isArray(rec.providers) ? rec.providers : {},
      };
    },
    write(next: StoredQuotaFile): void {
      writeFileAtomic(file, `${JSON.stringify(next, null, 2)}\n`, 0o600);
    },
  };
}
