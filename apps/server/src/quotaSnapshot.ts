import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getQuotaProvider, type CreditPackageItem } from "@oh-my-cursor/protocol";

const DSH_PROVIDER_ALIASES: Record<string, string> = {
  qodercn: "qoder",
  minimaxintl: "minimax",
  autoclawintl: "autoclaw",
};

export interface DshBridgeProviderData {
  accountCount: number;
  packages: CreditPackageItem[];
  lastClaimedAt?: string | null;
  lastMessage?: string;
  windowDays?: number | null;
  imminentDays?: number | null;
  loginKnown?: boolean;
  loginExpiresAt?: string | null;
  refreshable?: boolean;
}

export interface DshBridgeSnapshot {
  connected: boolean;
  dshHome: string;
  providers: Map<string, DshBridgeProviderData>;
}

function defaultDshHome(): string {
  const fromEnv = (process.env.DSH_HOME ?? "").trim();
  return fromEnv || path.join(os.homedir(), ".dsh");
}

export function readJsonSafe(filePath: string): unknown {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
  } catch {
    return null;
  }
}

function resolveInside(baseDir: string, ...segments: string[]): string | null {
  const resolvedBase = path.resolve(baseDir);
  const target = path.resolve(resolvedBase, ...segments);
  if (target === resolvedBase || target.startsWith(resolvedBase + path.sep)) {
    return target;
  }
  return null;
}

function canonicalProviderId(rawId: string): string {
  const lower = rawId.trim().toLowerCase();
  return DSH_PROVIDER_ALIASES[lower] ?? lower;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function toIsoDate(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const ms = value < 1e12 ? value * 1000 : value;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value.trim());
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return undefined;
}

function expiresToIso(value: unknown): string | undefined {
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return toIsoDate(Number(value.trim()));
  return toIsoDate(value);
}

function extractPackages(entry: Record<string, unknown>, prefix: string): CreditPackageItem[] {
  const results: CreditPackageItem[] = [];
  const rawPackages = Array.isArray(entry.packages)
    ? entry.packages
    : Array.isArray(entry.creditPackages)
      ? entry.creditPackages
      : [];

  rawPackages.forEach((raw, idx) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const pkg = raw as Record<string, unknown>;
    const remaining =
      toFiniteNumber(pkg.remaining) ??
      toFiniteNumber(pkg.balance) ??
      toFiniteNumber(pkg.amount) ??
      toFiniteNumber(pkg.available) ??
      0;
    if (remaining <= 0) return;
    const total = toFiniteNumber(pkg.total) ?? undefined;
    const label =
      (typeof pkg.label === "string" && pkg.label.trim()) ||
      (typeof pkg.name === "string" && pkg.name.trim()) ||
      `资源包 ${idx + 1}`;
    // Follow dsh-providers-hub priority: deductionEndTime > expiresAt > expiredTime.
    const expiresAt = toIsoDate(pkg.deductionEndTime) ?? toIsoDate(pkg.expiresAt) ?? toIsoDate(pkg.expiredTime);
    const expiringRemaining = toFiniteNumber(pkg.expiringRemaining) ?? undefined;
    results.push({
      id: `${prefix}-pkg-${idx}`,
      label,
      remaining,
      total,
      expiresAt,
      expiringRemaining,
    });
  });

  if (results.length === 0) {
    const scalarBalance =
      toFiniteNumber(entry.remaining) ??
      toFiniteNumber(entry.balance) ??
      toFiniteNumber(entry.total) ??
      toFiniteNumber(entry.credits);
    if (scalarBalance !== null && scalarBalance > 0) {
      results.push({
        id: `${prefix}-balance`,
        label: "账户可用余额",
        remaining: scalarBalance,
        expiresAt: toIsoDate(entry.deductionEndTime) ?? toIsoDate(entry.expiresAt) ?? toIsoDate(entry.expiredTime),
        expiringRemaining: toFiniteNumber(entry.expiringRemaining) ?? undefined,
      });
    }
  }
  return results;
}

function applyBalanceReadings(dshHome: string, providers: Map<string, DshBridgeProviderData>): boolean {
  const filePath = resolveInside(dshHome, "jet-hub", "cache", "balance-readings.json");
  if (!filePath) return false;
  const parsed = readJsonSafe(filePath);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const root = parsed as { version?: unknown; readings?: unknown };
  if (root.version !== 1 || !root.readings || typeof root.readings !== "object" || Array.isArray(root.readings)) {
    return false;
  }
  const grouped = new Map<string, { ids: Set<string>; packages: CreditPackageItem[] }>();
  for (const [key, value] of Object.entries(root.readings as Record<string, unknown>)) {
    const sep = key.indexOf(":");
    if (sep <= 0) continue;
    const id = canonicalProviderId(key.slice(0, sep));
    if (!getQuotaProvider(id)) continue;
    const accountId = key.slice(sep + 1);
    const slot = grouped.get(id) ?? { ids: new Set<string>(), packages: [] };
    slot.ids.add(accountId);
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const reading = (value as { reading?: unknown }).reading;
      const source =
        reading && typeof reading === "object" && !Array.isArray(reading)
          ? (reading as Record<string, unknown>)
          : null;
      const nested = source?.balance;
      const balance =
        nested && typeof nested === "object" && !Array.isArray(nested)
          ? (nested as Record<string, unknown>)
          : source;
      if (balance) slot.packages.push(...extractPackages(balance, `${id}-reading-${accountId}`));
    }
    grouped.set(id, slot);
  }
  for (const [id, slot] of grouped) {
    const existing = providers.get(id) ?? { accountCount: 0, packages: [] };
    existing.accountCount = slot.ids.size;
    existing.packages = slot.packages;
    providers.set(id, existing);
  }
  return true;
}

function applyAccountLogins(dshHome: string, providers: Map<string, DshBridgeProviderData>): void {
  const filePath = resolveInside(dshHome, "jet-hub", "state.json");
  if (!filePath) return;
  const parsed = readJsonSafe(filePath);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
  const accounts = (parsed as Record<string, unknown>).accounts;
  if (!Array.isArray(accounts)) return;

  const grouped = new Map<string, { count: number; expiresAt?: string; sawRefreshable: boolean; refreshable: boolean }>();
  for (const raw of accounts) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const entry = raw as Record<string, unknown>;
    if (entry.enabled === false) continue;
    const id = canonicalProviderId(typeof entry.provider === "string" ? entry.provider : "");
    if (!getQuotaProvider(id)) continue;
    const slot = grouped.get(id) ?? { count: 0, sawRefreshable: false, refreshable: false };
    slot.count += 1;
    if (typeof entry.refreshable === "boolean") {
      slot.sawRefreshable = true;
      slot.refreshable = slot.refreshable || entry.refreshable;
    }
    const expiresAt = expiresToIso(entry.expiresAt);
    if (expiresAt && (!slot.expiresAt || expiresAt < slot.expiresAt)) slot.expiresAt = expiresAt;
    grouped.set(id, slot);
  }

  for (const [id, slot] of grouped) {
    const existing = providers.get(id) ?? { accountCount: 0, packages: [] };
    if (existing.accountCount === 0) existing.accountCount = slot.count;
    existing.loginKnown = true;
    existing.loginExpiresAt = slot.expiresAt ?? null;
    if (slot.sawRefreshable) existing.refreshable = slot.refreshable;
    providers.set(id, existing);
  }
}

/**
 * Reads quota snapshots from the Jet Hub plugin directory (`$DSH_HOME/jet-hub`).
 * Tokens and cookies are ignored. Claiming and permanent locks go through `jetHubClient`.
 */
export function readDshBridgeSnapshot(dshHomeInput?: string): DshBridgeSnapshot {
  const dshHome = (dshHomeInput ?? "").trim() || defaultDshHome();
  const providers = new Map<string, DshBridgeProviderData>();
  const jetHubDir = resolveInside(dshHome, "jet-hub");
  if (!jetHubDir || !fs.existsSync(jetHubDir)) {
    return { connected: false, dshHome, providers };
  }

  let foundAnyValidFile = false;
  const candidateFiles = ["credits-cache.json", "state.json", "checkin-state.json", "accounts.json"];

  for (const filename of candidateFiles) {
    const filePath = resolveInside(jetHubDir, filename);
    if (!filePath) continue;
    const parsed = readJsonSafe(filePath);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    foundAnyValidFile = true;
    const root = parsed as Record<string, unknown>;
    const mapSource =
      root.providers && typeof root.providers === "object" && !Array.isArray(root.providers)
        ? (root.providers as Record<string, unknown>)
        : root;

    for (const [rawKey, rawVal] of Object.entries(mapSource)) {
      const id = canonicalProviderId(rawKey);
      if (!getQuotaProvider(id)) continue;
      if (!rawVal || typeof rawVal !== "object") continue;

      const existing = providers.get(id) ?? { accountCount: 0, packages: [] };
      const items: Record<string, unknown>[] = Array.isArray(rawVal)
        ? rawVal.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object" && !Array.isArray(x)))
        : [rawVal as Record<string, unknown>];

      for (let i = 0; i < items.length; i += 1) {
        const entry = items[i];
        const explicitCount = toFiniteNumber(entry.accountCount);
        if (explicitCount !== null && explicitCount > existing.accountCount) {
          existing.accountCount = Math.floor(explicitCount);
        } else if (Array.isArray(entry.accounts)) {
          existing.accountCount = Math.max(existing.accountCount, entry.accounts.length);
          entry.accounts.forEach((acc, accIdx) => {
            if (acc && typeof acc === "object" && !Array.isArray(acc)) {
              const accRec = acc as Record<string, unknown>;
              existing.packages.push(...extractPackages(accRec, `${id}-acc${accIdx}`));
              const accClaimed = toIsoDate(accRec.lastClaimedAt) ?? toIsoDate(accRec.lastCheckinAt);
              if (accClaimed && (!existing.lastClaimedAt || accClaimed > existing.lastClaimedAt)) {
                existing.lastClaimedAt = accClaimed;
              }
            }
          });
        } else if (existing.accountCount === 0) {
          existing.accountCount = 1;
        }

        const pkgs = extractPackages(entry, `${id}-${filename}-${i}`);
        if (pkgs.length > 0) {
          existing.packages.push(...pkgs);
        }
        const claimed = toIsoDate(entry.lastClaimedAt) ?? toIsoDate(entry.lastCheckinAt);
        if (claimed && (!existing.lastClaimedAt || claimed > existing.lastClaimedAt)) {
          existing.lastClaimedAt = claimed;
        }
        if (typeof entry.lastMessage === "string" && entry.lastMessage.trim()) {
          existing.lastMessage = entry.lastMessage.trim().slice(0, 160);
        }
        const win = toFiniteNumber(entry.windowDays);
        if (win !== null) existing.windowDays = win;
        const imm = toFiniteNumber(entry.imminentDays);
        if (imm !== null) existing.imminentDays = imm;
      }

      providers.set(id, existing);
    }
  }

  if (applyBalanceReadings(dshHome, providers)) foundAnyValidFile = true;
  applyAccountLogins(dshHome, providers);

  return { connected: foundAnyValidFile, dshHome, providers };
}
