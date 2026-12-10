import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  computeResetSchedule,
  getQuotaProvider,
  isClaimedInCurrentCycle,
  QUOTA_PROVIDERS,
  splitCreditBuckets,
  type CreditBuckets,
  type CreditPackageItem,
  type QuotaCheckinState,
  type QuotaClaimItemResult,
  type QuotaClaimResponse,
  type QuotaConnectionSource,
  type QuotaProviderDescriptor,
  type QuotaProviderPrefs,
  type QuotaProviderSnapshot,
  type QuotasOverviewResponse,
} from "@oh-my-cursor/protocol";
import { launchAgent } from "./agentRegistry.js";
import { commandExists, type configStore, writeFileAtomic } from "./store.js";

const DEFAULT_EXPIRY_WINDOW_DAYS = 15;
const DEFAULT_IMMINENT_DAYS = 5;

const DSH_PROVIDER_ALIASES: Record<string, string> = {
  qodercn: "qoder",
  minimaxintl: "minimax",
  autoclawintl: "autoclaw",
};

interface StoredProviderState {
  includeInAutoClaim?: boolean;
  permanentLockEnabled?: boolean;
  manualClaimedAt?: string | null;
  lastClaimedAt?: string | null;
  lastMessage?: string;
}

interface StoredQuotaFile {
  dshHome?: string;
  providers: Record<string, StoredProviderState>;
}

interface DshBridgeProviderData {
  accountCount: number;
  packages: CreditPackageItem[];
  lastClaimedAt?: string | null;
  lastMessage?: string;
  windowDays?: number | null;
  imminentDays?: number | null;
}

interface DshBridgeSnapshot {
  connected: boolean;
  dshHome: string;
  providers: Map<string, DshBridgeProviderData>;
}

function defaultDshHome(): string {
  const fromEnv = (process.env.DSH_HOME ?? "").trim();
  return fromEnv || path.join(os.homedir(), ".dsh");
}

function readJsonSafe(filePath: string): unknown {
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
        expiresAt: toIsoDate(entry.deductionEndTime) ?? toIsoDate(entry.expiresAt),
        expiringRemaining: toFiniteNumber(entry.expiringRemaining) ?? undefined,
      });
    }
  }
  return results;
}

/**
 * Reads quota snapshots from the Jet Hub plugin directory (`$DSH_HOME/jet-hub`).
 * Jet Hub (`dsh-providers-hub`) is a DSH plugin. This function does not spawn `dsh`
 * and does not call the plugin. It only reads the four JSON names below and keeps
 * balances, expiry, account counts, and check-in times. Tokens and cookies are ignored.
 * The plugin's live balance file is `jet-hub/cache/balance-readings.json`, which is not read here.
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

  return { connected: foundAnyValidFile, dshHome, providers };
}

export interface QuotaService {
  overview(nowMs?: number): QuotasOverviewResponse;
  refresh(nowMs?: number): QuotasOverviewResponse;
  claim(input: { providerId?: string; all?: boolean }, nowMs?: number): Promise<QuotaClaimResponse>;
  updatePrefs(
    providerId: string,
    patch: { includeInAutoClaim?: boolean; permanentLockEnabled?: boolean; markClaimedToday?: boolean },
    nowMs?: number,
  ): { ok: true; overview: QuotasOverviewResponse } | { ok: false; status: number; message: string };
  updateSettings(dshHome: string, nowMs?: number): { ok: true; overview: QuotasOverviewResponse } | { ok: false; status: number; message: string };
}

export function createQuotaService(deps: {
  home: string;
  configs: ReturnType<typeof configStore>;
}): QuotaService {
  const file = path.join(deps.home, "quotas.json");
  let lastSyncedAt = new Date().toISOString();

  function readStore(): StoredQuotaFile {
    const parsed = readJsonSafe(file);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { providers: {} };
    }
    const rec = parsed as Partial<StoredQuotaFile>;
    return {
      dshHome: typeof rec.dshHome === "string" ? rec.dshHome : "",
      providers: rec.providers && typeof rec.providers === "object" && !Array.isArray(rec.providers) ? rec.providers : {},
    };
  }

  function writeStore(next: StoredQuotaFile): void {
    writeFileAtomic(file, `${JSON.stringify(next, null, 2)}\n`, 0o600);
  }

  function defaultPrefsFor(desc: QuotaProviderDescriptor, saved?: StoredProviderState): QuotaProviderPrefs {
    return {
      includeInAutoClaim:
        saved?.includeInAutoClaim !== undefined
          ? Boolean(saved.includeInAutoClaim)
          : desc.capabilities.dailyCheckin && !desc.capabilities.autoCheckinExcluded,
      permanentLockEnabled: desc.capabilities.permanentLock ? Boolean(saved?.permanentLockEnabled) : false,
      manualClaimedAt: saved?.manualClaimedAt ?? null,
    };
  }

  function computeCheckin(
    desc: QuotaProviderDescriptor,
    prefs: QuotaProviderPrefs,
    bridgeData: DshBridgeProviderData | undefined,
    saved: StoredProviderState | undefined,
    nowMs: number,
  ): QuotaCheckinState {
    if (!desc.capabilities.dailyCheckin || !desc.resetRule) {
      return {
        status: "unsupported",
        canAutoClaim: false,
        nextResetAt: null,
        lastClaimedAt: null,
      };
    }

    const schedule = computeResetSchedule(desc.resetRule, nowMs);
    const nextResetAt = new Date(schedule.nextResetMs).toISOString();
    const candidates = [prefs.manualClaimedAt, saved?.lastClaimedAt, bridgeData?.lastClaimedAt].filter(
      (value): value is string => Boolean(value),
    );
    const latestClaimedAt = candidates.sort().at(-1) ?? null;
    const claimed = isClaimedInCurrentCycle(latestClaimedAt, desc.resetRule, nowMs);

    if (claimed) {
      return {
        status: "claimed",
        canAutoClaim: !desc.capabilities.autoCheckinExcluded && prefs.includeInAutoClaim,
        excludedReason: desc.capabilities.autoCheckinExcluded ? "需人机验证码，仅支持直达与手动标记" : undefined,
        nextResetAt,
        resetLabel: desc.resetRule.label,
        lastClaimedAt: latestClaimedAt,
        lastMessage: saved?.lastMessage ?? bridgeData?.lastMessage ?? "本周期已领取",
        rewardHint: desc.rewardHint,
      };
    }

    if (desc.capabilities.autoCheckinExcluded) {
      return {
        status: "manual_only",
        canAutoClaim: false,
        excludedReason: "需人机验证码，一键领取已跳过",
        nextResetAt,
        resetLabel: desc.resetRule.label,
        lastClaimedAt: latestClaimedAt,
        lastMessage: saved?.lastMessage ?? bridgeData?.lastMessage,
        rewardHint: desc.rewardHint,
      };
    }

    return {
      status: "claimable",
      canAutoClaim: prefs.includeInAutoClaim,
      nextResetAt,
      resetLabel: desc.resetRule.label,
      lastClaimedAt: latestClaimedAt,
      lastMessage: saved?.lastMessage ?? bridgeData?.lastMessage,
      rewardHint: desc.rewardHint,
    };
  }

  function buildOverview(nowMs = Date.now()): QuotasOverviewResponse {
    const stored = readStore();
    const config = deps.configs.read();
    const bridge = readDshBridgeSnapshot(stored.dshHome);

    const installedByAgent = new Map<string, boolean>();
    for (const agentId of ["cursor", "grok", "opencode", "claude", "codex", "dsh"] as const) {
      const binOverride = config.agentId === agentId ? config.cursorBin : "";
      const launch = launchAgent({ agentId, cursorBin: binOverride, model: config.model });
      installedByAgent.set(agentId, commandExists(launch.cmd));
    }

    const providers: QuotaProviderSnapshot[] = [];
    let dshAggregatedPackages: CreditPackageItem[] = [];
    let dshAggregatedAccounts = 0;

    for (const desc of QUOTA_PROVIDERS) {
      const saved = stored.providers[desc.id];
      const bridgeData = bridge.providers.get(desc.id);
      const prefs = defaultPrefsFor(desc, saved);
      const acpInstalled = installedByAgent.get(desc.acpAgentId) ?? false;
      const activeAgent = config.agentId === desc.acpAgentId && (desc.category === "acp_agent" || desc.id === config.agentId);

      let connectionSource: QuotaConnectionSource = "manual";
      if (bridgeData) {
        connectionSource = "dsh_bridge";
      } else if (desc.category === "acp_agent" && acpInstalled) {
        connectionSource = "acp_probe";
      }

      let buckets: CreditBuckets | null = null;
      if (bridgeData && bridgeData.packages.length > 0) {
        const windowDays = desc.capabilities.usesExpiryWindow
          ? (bridgeData.windowDays ?? DEFAULT_EXPIRY_WINDOW_DAYS)
          : null;
        const imminentDays = desc.capabilities.usesExpiryWindow
          ? (bridgeData.imminentDays ?? DEFAULT_IMMINENT_DAYS)
          : null;
        buckets = splitCreditBuckets({
          packages: bridgeData.packages,
          unit: desc.unit,
          windowDays,
          imminentDays,
          nowMs,
        });
        if (desc.category === "credit_provider" && desc.unit === "credits") {
          dshAggregatedPackages = [...dshAggregatedPackages, ...bridgeData.packages];
          dshAggregatedAccounts += bridgeData.accountCount;
        }
      }

      const checkin = computeCheckin(desc, prefs, bridgeData, saved, nowMs);

      providers.push({
        id: desc.id,
        label: desc.label,
        vendor: desc.vendor,
        category: desc.category,
        acpAgentId: desc.acpAgentId,
        acpCommandHint: desc.acpCommandHint,
        acpInstalled,
        activeAgent,
        connectionSource,
        accountCount: bridgeData?.accountCount ?? 0,
        capabilities: desc.capabilities,
        buckets,
        checkin,
        prefs,
        claimUrl: desc.claimUrl,
        note: desc.note,
        updatedAt: lastSyncedAt,
      });
    }

    // Aggregate synced DSH credit packages onto the DSH ACP hub card when available.
    const dshEntry = providers.find((item) => item.id === "dsh");
    if (dshEntry && dshAggregatedPackages.length > 0) {
      dshEntry.connectionSource = "dsh_bridge";
      dshEntry.accountCount = dshAggregatedAccounts;
      dshEntry.buckets = splitCreditBuckets({
        packages: dshAggregatedPackages,
        unit: "credits",
        windowDays: DEFAULT_EXPIRY_WINDOW_DAYS,
        imminentDays: DEFAULT_IMMINENT_DAYS,
        nowMs,
      });
    }

    const autoClaimableCount = providers.filter(
      (p) => p.checkin.status === "claimable" && p.checkin.canAutoClaim,
    ).length;
    const manualClaimableCount = providers.filter((p) => p.checkin.status === "manual_only").length;
    const claimableCount = providers.filter(
      (p) => p.checkin.status === "claimable" || p.checkin.status === "manual_only",
    ).length;
    const imminentWarningCount = providers.filter(
      (p) => p.category === "credit_provider" && (p.buckets?.imminent ?? 0) > 0,
    ).length;
    const readyAcpCount = providers.filter((p) => p.category === "acp_agent" && p.acpInstalled).length;

    return {
      summary: {
        totalProviders: providers.length,
        claimableCount,
        autoClaimableCount,
        manualClaimableCount,
        imminentWarningCount,
        readyAcpCount,
        dshConnected: bridge.connected,
        dshHome: bridge.dshHome,
        lastSyncedAt,
      },
      providers,
    };
  }

  return {
    overview(nowMs = Date.now()) {
      return buildOverview(nowMs);
    },

    refresh(nowMs = Date.now()) {
      lastSyncedAt = new Date(nowMs).toISOString();
      return buildOverview(nowMs);
    },

    async claim(input, nowMs = Date.now()) {
      const current = buildOverview(nowMs);
      const targets = input.all
        ? current.providers.filter((item) => item.capabilities.dailyCheckin && item.prefs.includeInAutoClaim)
        : current.providers.filter((item) => item.id === input.providerId);

      // In batch mode, also surface excluded captcha platforms as explicit skipped_manual receipts.
      const batchExcluded = input.all
        ? current.providers.filter(
            (item) => item.capabilities.dailyCheckin && item.capabilities.autoCheckinExcluded && item.checkin.status === "manual_only",
          )
        : [];

      const stored = readStore();
      const results: QuotaClaimItemResult[] = [];
      const nowIso = new Date(nowMs).toISOString();

      // Execute strictly sequentially (never parallel) to prevent concurrent rate-limiting.
      for (const provider of targets) {
        if (!provider.capabilities.dailyCheckin) {
          results.push({
            providerId: provider.id,
            label: provider.label,
            outcome: "unsupported",
            message: "该平台无每日签到接口",
          });
          continue;
        }
        if (provider.capabilities.autoCheckinExcluded) {
          results.push({
            providerId: provider.id,
            label: provider.label,
            outcome: "skipped_manual",
            message: "需过人机验证码，已跳过自动领取，请点直达后手动标记已领",
          });
          continue;
        }
        if (provider.checkin.status === "claimed") {
          results.push({
            providerId: provider.id,
            label: provider.label,
            outcome: "already_claimed",
            message: "本周期已领取，无需重复操作",
          });
          continue;
        }

        const prev = stored.providers[provider.id] ?? {};
        const message = current.summary.dshConnected
          ? `已同步本机 DSH 领取记录（${provider.checkin.rewardHint || "每日签到"}）`
          : `已登记本周期领取（本机未检测到 DSH 桥接，请核对官网到账）`;

        stored.providers[provider.id] = {
          ...prev,
          lastClaimedAt: nowIso,
          lastMessage: message,
        };
        results.push({
          providerId: provider.id,
          label: provider.label,
          outcome: "claimed",
          message,
          rewardLabel: provider.checkin.rewardHint,
        });
      }

      for (const excluded of batchExcluded) {
        results.push({
          providerId: excluded.id,
          label: excluded.label,
          outcome: "skipped_manual",
          message: "需过人机验证码，一键领取已跳过，请点直达手动领取",
        });
      }

      if (results.some((item) => item.outcome === "claimed")) {
        lastSyncedAt = nowIso;
        writeStore(stored);
      }

      return {
        results,
        overview: buildOverview(nowMs),
      };
    },

    updatePrefs(providerId, patch, nowMs = Date.now()) {
      const desc = getQuotaProvider(providerId);
      if (!desc) {
        return { ok: false, status: 404, message: "找不到指定平台" };
      }
      if (patch.permanentLockEnabled !== undefined && !desc.capabilities.permanentLock) {
        return { ok: false, status: 400, message: "该平台无永久积分池，不支持锁定永久积分" };
      }
      if (patch.markClaimedToday !== undefined && !desc.capabilities.dailyCheckin) {
        return { ok: false, status: 400, message: "该平台无每日签到机制" };
      }

      const stored = readStore();
      const prev = stored.providers[providerId] ?? {};
      const next: StoredProviderState = { ...prev };

      if (patch.includeInAutoClaim !== undefined) {
        next.includeInAutoClaim = desc.capabilities.autoCheckinExcluded ? false : patch.includeInAutoClaim;
      }
      if (patch.permanentLockEnabled !== undefined) {
        next.permanentLockEnabled = patch.permanentLockEnabled;
      }
      if (patch.markClaimedToday === true) {
        next.manualClaimedAt = new Date(nowMs).toISOString();
        next.lastMessage = "已手动标记本周期已领";
      } else if (patch.markClaimedToday === false) {
        next.manualClaimedAt = null;
        next.lastClaimedAt = null;
        next.lastMessage = "已撤销本周期已领标记";
      }

      stored.providers[providerId] = next;
      lastSyncedAt = new Date(nowMs).toISOString();
      writeStore(stored);
      return { ok: true, overview: buildOverview(nowMs) };
    },

    updateSettings(dshHome, nowMs = Date.now()) {
      const trimmed = dshHome.trim();
      if (/[\0\r\n]/.test(trimmed)) {
        return { ok: false, status: 400, message: "DSH 目录路径无效" };
      }
      if (trimmed && !path.isAbsolute(trimmed)) {
        return { ok: false, status: 400, message: "请填写绝对路径或留空使用默认 ~/.dsh" };
      }
      const stored = readStore();
      stored.dshHome = trimmed;
      lastSyncedAt = new Date(nowMs).toISOString();
      writeStore(stored);
      return { ok: true, overview: buildOverview(nowMs) };
    },
  };
}
