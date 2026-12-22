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
  type QuotaLoginRenewal,
  type QuotaLoginState,
  type QuotaProviderDescriptor,
  type QuotaProviderPrefs,
  type QuotaProviderSnapshot,
  type QuotasOverviewResponse,
} from "@oh-my-cursor/protocol";
import { launchAgent } from "./agentRegistry.js";
import { liveJetHubClient, type JetHubClient } from "./jetHubClient.js";
import { readDshBridgeSnapshot, type DshBridgeProviderData } from "./quotaSnapshot.js";
import { quotaStore, type StoredProviderState } from "./quotaStore.js";
import { commandExists, type configStore } from "./store.js";

export { readDshBridgeSnapshot } from "./quotaSnapshot.js";

const DEFAULT_EXPIRY_WINDOW_DAYS = 15;
const DEFAULT_IMMINENT_DAYS = 5;

function loginFor(desc: QuotaProviderDescriptor, bridgeData: DshBridgeProviderData | undefined, nowMs: number): QuotaLoginState {
  const hasAccount = Boolean(bridgeData && (bridgeData.accountCount > 0 || bridgeData.packages.length > 0));
  if (!hasAccount && bridgeData?.loginKnown !== true) {
    return { status: "none", expiresAt: null, renewal: "unknown" };
  }
  const expiresAt = bridgeData?.loginExpiresAt ?? null;
  const expired = Boolean(expiresAt && Date.parse(expiresAt) <= nowMs);
  const renewal: QuotaLoginRenewal =
    desc.id === "zcode" ? "manual" : bridgeData?.refreshable === true ? "auto" : bridgeData?.refreshable === false ? "manual" : "unknown";
  return { status: expired ? "expired" : "active", expiresAt, renewal };
}

export interface QuotaService {
  overview(nowMs?: number): QuotasOverviewResponse;
  refresh(nowMs?: number): QuotasOverviewResponse;
  claim(input: { providerId?: string; all?: boolean }, nowMs?: number): Promise<QuotaClaimResponse>;
  updatePrefs(
    providerId: string,
    patch: { includeInAutoClaim?: boolean; permanentLockEnabled?: boolean; markClaimedToday?: boolean },
    nowMs?: number,
  ): Promise<{ ok: true; overview: QuotasOverviewResponse } | { ok: false; status: number; message: string }>;
  updateSettings(dshHome: string, nowMs?: number): { ok: true; overview: QuotasOverviewResponse } | { ok: false; status: number; message: string };
}

function mapPluginClaim(value: unknown): { outcome: QuotaClaimItemResult["outcome"]; message: string } {
  const rec = value && typeof value === "object" ? (value as { results?: unknown }) : null;
  const rows = Array.isArray(rec?.results) ? rec.results : [];
  if (rows.length === 0) {
    return { outcome: "failed", message: "Jet Hub 没有返回账号领取结果" };
  }
  let claimed = 0;
  let already = 0;
  let failed = 0;
  const messages: string[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") {
      failed += 1;
      continue;
    }
    const outcome = (row as { outcome?: { kind?: unknown; message?: unknown } }).outcome;
    const kind = typeof outcome?.kind === "string" ? outcome.kind : "";
    if (typeof outcome?.message === "string" && outcome.message.trim()) messages.push(outcome.message.trim());
    if (kind === "claimed") claimed += 1;
    else if (kind === "already-claimed") already += 1;
    else failed += 1;
  }
  const message = messages[0] ?? (claimed > 0 ? "已领取" : already > 0 ? "本周期已领取" : "领取失败");
  if (claimed > 0) return { outcome: "claimed", message };
  if (failed === 0 && already > 0) return { outcome: "already_claimed", message };
  return { outcome: "failed", message };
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
  const hasAccount = Boolean(bridgeData && (bridgeData.accountCount > 0 || bridgeData.packages.length > 0));
  if (!hasAccount) {
    return {
      status: "unlinked",
      canAutoClaim: false,
      nextResetAt,
      resetLabel: desc.resetRule.label,
      lastClaimedAt: null,
      lastMessage: "Jet Hub 里还没有这个平台的账号",
      rewardHint: desc.rewardHint,
    };
  }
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

export function createQuotaService(deps: {
  home: string;
  configs: ReturnType<typeof configStore>;
  jetHub?: JetHubClient;
}): QuotaService {
  const store = quotaStore(deps.home);
  const jetHub = deps.jetHub ?? liveJetHubClient();
  let lastSyncedAt = new Date().toISOString();

  function buildOverview(nowMs = Date.now()): QuotasOverviewResponse {
    const stored = store.read();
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
        checkin: computeCheckin(desc, prefs, bridgeData, saved, nowMs),
        login: loginFor(desc, bridgeData, nowMs),
        prefs,
        claimUrl: desc.claimUrl,
        note: desc.note,
        updatedAt: lastSyncedAt,
      });
    }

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
        ? current.providers.filter((item) => item.checkin.status === "claimable" && item.checkin.canAutoClaim)
        : current.providers.filter((item) => item.id === input.providerId);

      const batchExcluded = input.all
        ? current.providers.filter(
            (item) => item.capabilities.dailyCheckin && item.capabilities.autoCheckinExcluded && item.checkin.status === "manual_only",
          )
        : [];

      const stored = store.read();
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
        if (input.all && provider.capabilities.autoCheckinExcluded) continue;
        if (provider.checkin.status === "unlinked") {
          results.push({
            providerId: provider.id,
            label: provider.label,
            outcome: "failed",
            message: "Jet Hub 里还没有这个平台的账号。请先在插件设置页登录",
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

        const remote = await jetHub.claim(provider.id);
        if (!remote.ok) {
          results.push({
            providerId: provider.id,
            label: provider.label,
            outcome: "failed",
            message: remote.error || "Jet Hub 领取失败",
          });
          continue;
        }
        const mapped = mapPluginClaim(remote.value);
        if (mapped.outcome === "claimed" || mapped.outcome === "already_claimed") {
          const prev = stored.providers[provider.id] ?? {};
          stored.providers[provider.id] = {
            ...prev,
            lastClaimedAt: nowIso,
            lastMessage: mapped.message,
          };
        }
        results.push({
          providerId: provider.id,
          label: provider.label,
          outcome: mapped.outcome,
          message: mapped.message,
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

      if (results.some((item) => item.outcome === "claimed" || item.outcome === "already_claimed")) {
        lastSyncedAt = nowIso;
        store.write(stored);
      }

      return {
        results,
        overview: buildOverview(nowMs),
      };
    },

    async updatePrefs(providerId, patch, nowMs = Date.now()) {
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

      const stored = store.read();
      const prev = stored.providers[providerId] ?? {};
      const next: StoredProviderState = { ...prev };

      if (patch.includeInAutoClaim !== undefined) {
        next.includeInAutoClaim = desc.capabilities.autoCheckinExcluded ? false : patch.includeInAutoClaim;
      }
      if (patch.permanentLockEnabled !== undefined) {
        const remote = await jetHub.lock(providerId, patch.permanentLockEnabled);
        if (!remote.ok) {
          return { ok: false, status: 502, message: remote.error || "Jet Hub 没有锁定永久积分" };
        }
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
      store.write(stored);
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
      const stored = store.read();
      stored.dshHome = trimmed;
      lastSyncedAt = new Date(nowMs).toISOString();
      store.write(stored);
      return { ok: true, overview: buildOverview(nowMs) };
    },
  };
}
