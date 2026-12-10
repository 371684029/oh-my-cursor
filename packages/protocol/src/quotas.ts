import { z } from "zod";
import { AGENT_IDS, type AgentId } from "./agents.js";

export type QuotaCategory = "acp_agent" | "credit_provider";
export type QuotaConnectionSource = "dsh_bridge" | "acp_probe" | "manual";
export type QuotaCheckinStatus = "claimable" | "claimed" | "manual_only" | "unsupported" | "unlinked";
export type QuotaLoginStatus = "none" | "active" | "expired";
export type QuotaLoginRenewal = "auto" | "manual" | "unknown";
export type QuotaUnit = "credits" | "tokens" | "usd";

export interface QuotaCapabilities {
  balance: boolean;
  dailyCheckin: boolean;
  onboardingTasks: boolean;
  creditPackages: boolean;
  usesExpiryWindow: boolean;
  permanentLock: boolean;
  autoCheckinExcluded: boolean;
}

export interface QuotaResetRule {
  /** Timezone offset from UTC in minutes (480 = UTC+8). */
  timezoneOffsetMinutes: number;
  /** Hour of day (0-23) in that timezone when daily credits reset. */
  resetHour: number;
  /** Human-readable Chinese cadence label. */
  label: string;
}

export interface QuotaProviderDescriptor {
  id: string;
  label: string;
  vendor: string;
  category: QuotaCategory;
  /** Which ACP agent handles sessions for this platform. */
  acpAgentId: AgentId;
  /** Human-readable ACP route summary. */
  acpCommandHint: string;
  /** Default display unit for numeric balances. */
  unit: QuotaUnit;
  capabilities: QuotaCapabilities;
  /** Daily reset cadence for platforms that support check-in / daily claims. */
  resetRule?: QuotaResetRule;
  /** Verified https: URL where users can inspect credits or manually claim rewards. */
  claimUrl?: string;
  /** Concise note about quota structure, expiry behavior, or captcha caveats. */
  note: string;
  /** Reward summary label shown when a claim succeeds or is available. */
  rewardHint?: string;
}

const DEFAULT_RESET_MIDNIGHT_CST: QuotaResetRule = {
  timezoneOffsetMinutes: 480,
  resetHour: 0,
  label: "每日 00:00 (UTC+8) 刷新",
};

const QODER_RESET_10AM_CST: QuotaResetRule = {
  timezoneOffsetMinutes: 480,
  resetHour: 10,
  label: "每日 10:00 (UTC+8) 刷新",
};

const EMPTY_CAPABILITIES: QuotaCapabilities = Object.freeze({
  balance: false,
  dailyCheckin: false,
  onboardingTasks: false,
  creditPackages: false,
  usesExpiryWindow: false,
  permanentLock: false,
  autoCheckinExcluded: false,
});

function caps(partial: Partial<QuotaCapabilities>): QuotaCapabilities {
  return Object.freeze({
    ...EMPTY_CAPABILITIES,
    ...partial,
  });
}

/**
 * Single source of truth for supported ACP agents & high-value credit platforms.
 * Capabilities default to false so unsupported platforms never render dead controls
 * or trigger doomed upstream requests (inspired by iJetLi/dsh-providers-hub).
 */
export const QUOTA_PROVIDERS: readonly QuotaProviderDescriptor[] = Object.freeze([
  {
    id: "dsh",
    label: "DSH (DeepSeek Harness)",
    vendor: "DeepSeek Harness",
    category: "acp_agent",
    acpAgentId: "dsh",
    acpCommandHint: "dsh --profile acp",
    unit: "credits",
    capabilities: caps({ balance: true }),
    claimUrl: "https://github.com/iJetLi/dsh-providers-hub",
    note: "对话走本机 dsh --profile acp。这一行的积分是 Jet Hub 快照里各平台积分的加总，不是 DSH 自己的账单。",
  },
  {
    id: "cursor",
    label: "Cursor",
    vendor: "Cursor",
    category: "acp_agent",
    acpAgentId: "cursor",
    acpCommandHint: "agent acp",
    unit: "usd",
    capabilities: caps({ balance: true }),
    claimUrl: "https://cursor.com/dashboard",
    note: "支持 CURSOR_API_KEY 或本机 agent login；无每日签到接口",
  },
  {
    id: "grok",
    label: "grok build",
    vendor: "xAI / 第三方网关",
    category: "acp_agent",
    acpAgentId: "grok",
    acpCommandHint: "grok agent --always-approve stdio",
    unit: "tokens",
    capabilities: caps({ balance: true }),
    note: "复用 ~/.grok/config.toml 与网关密钥，记录会话上下文用量",
  },
  {
    id: "opencode",
    label: "OpenCode",
    vendor: "OpenCode",
    category: "acp_agent",
    acpAgentId: "opencode",
    acpCommandHint: "opencode acp",
    unit: "credits",
    capabilities: caps({ balance: true }),
    claimUrl: "https://opencode.ai",
    note: "由 OpenCode 自身登录态管理余额，无每日签到接口",
  },
  {
    id: "claude",
    label: "Claude",
    vendor: "Anthropic",
    category: "acp_agent",
    acpAgentId: "claude",
    acpCommandHint: "claude-agent-acp",
    unit: "tokens",
    capabilities: caps({ balance: true }),
    claimUrl: "https://claude.ai/settings/usage",
    note: "使用本机 Claude 订阅或 API 登录态，无每日签到接口",
  },
  {
    id: "codex",
    label: "Codex",
    vendor: "OpenAI",
    category: "acp_agent",
    acpAgentId: "codex",
    acpCommandHint: "codex-acp",
    unit: "tokens",
    capabilities: caps({ balance: true }),
    claimUrl: "https://chatgpt.com/codex/settings/usage",
    note: "使用本机 Codex 登录态，无每日签到接口",
  },
  {
    id: "codearts",
    label: "CodeArts",
    vendor: "华为云",
    category: "credit_provider",
    acpAgentId: "dsh",
    acpCommandHint: "余额来自 Jet Hub 快照，不经过 ACP",
    unit: "credits",
    capabilities: caps({
      balance: true,
      dailyCheckin: true,
      creditPackages: true,
      usesExpiryWindow: true,
      permanentLock: false,
    }),
    resetRule: DEFAULT_RESET_MIDNIGHT_CST,
    claimUrl: "https://www.huaweicloud.com/product/codeartside.html",
    rewardHint: "每日签到积分包（+30天有效）",
    note: "基础包随周期作废、赠送包发放 +30 天到期；无永久池，因此不提供锁定永久积分",
  },
  {
    id: "buddy",
    label: "CodeBuddy",
    vendor: "腾讯",
    category: "credit_provider",
    acpAgentId: "dsh",
    acpCommandHint: "余额来自 Jet Hub 快照，不经过 ACP",
    unit: "credits",
    capabilities: caps({
      balance: true,
      dailyCheckin: true,
      onboardingTasks: true,
      creditPackages: true,
      usesExpiryWindow: true,
      permanentLock: true,
    }),
    resetRule: DEFAULT_RESET_MIDNIGHT_CST,
    claimUrl: "https://copilot.tencent.com",
    rewardHint: "每日签到 + 成长任务积分",
    note: "支持 5 天临期 / 15 天短期 / 永久三档分桶，支持锁定永久积分避免误烧",
  },
  {
    id: "workbuddy",
    label: "WorkBuddy",
    vendor: "腾讯国际版",
    category: "credit_provider",
    acpAgentId: "dsh",
    acpCommandHint: "余额来自 Jet Hub 快照，不经过 ACP",
    unit: "credits",
    capabilities: caps({
      balance: true,
      dailyCheckin: true,
      creditPackages: true,
      usesExpiryWindow: true,
      permanentLock: true,
    }),
    resetRule: DEFAULT_RESET_MIDNIGHT_CST,
    claimUrl: "https://www.codebuddy.ai",
    rewardHint: "每日签到 + 活跃上报积分",
    note: "国际版端点与国内版同形，支持临期优先消耗与永久积分锁定",
  },
  {
    id: "trae",
    label: "TRAE",
    vendor: "字节跳动",
    category: "credit_provider",
    acpAgentId: "dsh",
    acpCommandHint: "余额来自 Jet Hub 快照，不经过 ACP",
    unit: "credits",
    capabilities: caps({
      balance: true,
      dailyCheckin: true,
      creditPackages: true,
      usesExpiryWindow: true,
      permanentLock: true,
    }),
    resetRule: DEFAULT_RESET_MIDNIGHT_CST,
    claimUrl: "https://www.trae.ai",
    rewardHint: "每日签到积分",
    note: "支持资源包到期分桶与锁定永久积分，建议优先消耗临期额度",
  },
  {
    id: "qoder",
    label: "Qoder / Qoder CN",
    vendor: "阿里系",
    category: "credit_provider",
    acpAgentId: "dsh",
    acpCommandHint: "余额来自 Jet Hub 快照，不经过 ACP",
    unit: "credits",
    capabilities: caps({
      balance: true,
      dailyCheckin: true,
      creditPackages: true,
      usesExpiryWindow: true,
      permanentLock: true,
    }),
    resetRule: QODER_RESET_10AM_CST,
    claimUrl: "https://qoder.com",
    rewardHint: "每日 10:00 活动额度领取",
    note: "活动每日 10:00 (UTC+8) 刷新；支持个人资源包与幂等领取",
  },
  {
    id: "lobsterai",
    label: "LobsterAI",
    vendor: "有道",
    category: "credit_provider",
    acpAgentId: "dsh",
    acpCommandHint: "余额来自 Jet Hub 快照，不经过 ACP",
    unit: "credits",
    capabilities: caps({
      balance: true,
      dailyCheckin: true,
      creditPackages: true,
      usesExpiryWindow: true,
      permanentLock: true,
    }),
    resetRule: DEFAULT_RESET_MIDNIGHT_CST,
    claimUrl: "https://youdao.com",
    rewardHint: "每日活动签到积分",
    note: "三步活动签到流，支持临期/短期/永久三档分桶与永久锁",
  },
  {
    id: "minimax",
    label: "MiniMax Code",
    vendor: "MiniMax (国内/国际)",
    category: "credit_provider",
    acpAgentId: "dsh",
    acpCommandHint: "余额来自 Jet Hub 快照，不经过 ACP",
    unit: "credits",
    capabilities: caps({
      balance: true,
      dailyCheckin: true,
      creditPackages: true,
      usesExpiryWindow: true,
      permanentLock: true,
    }),
    resetRule: DEFAULT_RESET_MIDNIGHT_CST,
    claimUrl: "https://platform.minimaxi.com",
    rewardHint: "每日签到积分（双站通用）",
    note: "覆盖国内与国际双站，支持资源包分桶及锁定永久积分",
  },
  {
    id: "zcode",
    label: "ZCode",
    vendor: "智谱 z.ai",
    category: "credit_provider",
    acpAgentId: "dsh",
    acpCommandHint: "余额来自 Jet Hub 快照，不经过 ACP",
    unit: "tokens",
    capabilities: caps({
      balance: true,
      dailyCheckin: true,
      autoCheckinExcluded: true,
    }),
    resetRule: DEFAULT_RESET_MIDNIGHT_CST,
    claimUrl: "https://z.ai",
    rewardHint: "每日领取 + 营销活动 Token",
    note: "领取需过阿里云人机验证码（设备限流），一键领取默认跳过，请点直达后手动标记已领",
  },
  {
    id: "modelscope",
    label: "ModelScope",
    vendor: "魔搭社区",
    category: "credit_provider",
    acpAgentId: "dsh",
    acpCommandHint: "余额来自 Jet Hub 快照，不经过 ACP",
    unit: "credits",
    capabilities: caps({
      balance: true,
      dailyCheckin: true,
    }),
    resetRule: DEFAULT_RESET_MIDNIGHT_CST,
    claimUrl: "https://modelscope.cn",
    rewardHint: "每日登录魔粒奖励",
    note: "长期 API Key 配合每日登录奖励，可独立开关是否参与一键领取",
  },
  {
    id: "autoclaw",
    label: "AutoClaw",
    vendor: "智谱 (国内/国际)",
    category: "credit_provider",
    acpAgentId: "dsh",
    acpCommandHint: "余额来自 Jet Hub 快照，不经过 ACP",
    unit: "credits",
    capabilities: caps({
      balance: true,
      dailyCheckin: true,
      creditPackages: true,
      usesExpiryWindow: true,
      permanentLock: true,
    }),
    resetRule: DEFAULT_RESET_MIDNIGHT_CST,
    claimUrl: "https://z.ai",
    rewardHint: "每日签到积分包",
    note: "支持本机桌面端登录态同步、积分包到期分桶与永久积分锁定",
  },
]);

const PROVIDER_MAP = new Map<string, QuotaProviderDescriptor>(QUOTA_PROVIDERS.map((item) => [item.id, item]));

export function getQuotaProvider(id: string): QuotaProviderDescriptor | undefined {
  return PROVIDER_MAP.get(id);
}

/** Default-off capability lookup: unregistered IDs always return all false. */
export function getQuotaCapabilities(id: string): QuotaCapabilities {
  return PROVIDER_MAP.get(id)?.capabilities ?? EMPTY_CAPABILITIES;
}

export interface CreditPackageItem {
  id: string;
  label: string;
  remaining: number;
  total?: number;
  /** Exact ISO expiration timestamp when upstream reports one. Never fabricated. */
  expiresAt?: string;
  /** Optional scalar expiring subset (e.g. CodeArts package_credit_expiring_amount). */
  expiringRemaining?: number;
}

export interface CreditBuckets {
  total: number;
  imminent: number;
  shortTerm: number;
  permanent: number;
  windowDays: number | null;
  imminentDays: number | null;
  /** Minimum days until expiry among dated packages with remaining > 0; null if none. */
  soonestExpiryDays: number | null;
  unit: QuotaUnit;
  packages: CreditPackageItem[];
}

export interface QuotaCheckinState {
  status: QuotaCheckinStatus;
  canAutoClaim: boolean;
  excludedReason?: string;
  nextResetAt: string | null;
  resetLabel?: string;
  lastClaimedAt: string | null;
  lastMessage?: string;
  rewardHint?: string;
}

export interface QuotaLoginState {
  status: QuotaLoginStatus;
  /** ISO time from Jet Hub state.json expiresAt. Null when the plugin did not record one. */
  expiresAt: string | null;
  renewal: QuotaLoginRenewal;
}

export interface QuotaProviderPrefs {
  includeInAutoClaim: boolean;
  permanentLockEnabled: boolean;
  manualClaimedAt: string | null;
}

export interface QuotaProviderSnapshot {
  id: string;
  label: string;
  vendor: string;
  category: QuotaCategory;
  acpAgentId: AgentId;
  acpCommandHint: string;
  acpInstalled: boolean;
  activeAgent: boolean;
  connectionSource: QuotaConnectionSource;
  accountCount: number;
  capabilities: QuotaCapabilities;
  buckets: CreditBuckets | null;
  checkin: QuotaCheckinState;
  login: QuotaLoginState;
  prefs: QuotaProviderPrefs;
  claimUrl?: string;
  note: string;
  updatedAt: string;
}

export interface QuotasSummary {
  totalProviders: number;
  claimableCount: number;
  autoClaimableCount: number;
  manualClaimableCount: number;
  imminentWarningCount: number;
  readyAcpCount: number;
  dshConnected: boolean;
  dshHome: string;
  lastSyncedAt: string;
}

export interface QuotasOverviewResponse {
  summary: QuotasSummary;
  providers: QuotaProviderSnapshot[];
}

export interface QuotaClaimItemResult {
  providerId: string;
  label: string;
  outcome: "claimed" | "already_claimed" | "skipped_manual" | "unsupported" | "failed";
  message: string;
  rewardLabel?: string;
}

export interface QuotaClaimResponse {
  results: QuotaClaimItemResult[];
  overview: QuotasOverviewResponse;
}

const MS_PER_DAY = 86_400_000;

/**
 * Defensive window normalization inspired by dsh-providers-hub/credit-expiry.js:
 * null / undefined / empty string MUST return null rather than coercing to 0.
 */
export function normalizeWindowDays(windowDays: unknown): number | null {
  if (windowDays === undefined || windowDays === null || windowDays === "") return null;
  const parsed = Number(windowDays);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Imminent sub-window normalization: clamped to <= windowDays so shortTerm never goes negative.
 */
export function normalizeImminentDays(imminentDays: unknown, windowDays: number | null): number | null {
  if (windowDays === null) return null;
  if (imminentDays === undefined || imminentDays === null || imminentDays === "") return windowDays;
  const parsed = Number(imminentDays);
  if (!Number.isFinite(parsed) || parsed < 0) return windowDays;
  return Math.min(parsed, windowDays);
}

/**
 * Splits credit packages into 3 tiers:
 * - imminent: expires within `imminentDays` (default 5 days)
 * - shortTerm: expires within `(imminentDays, windowDays]` (default 5-15 days)
 * - permanent: expires after `windowDays` or has no expiration date
 */
export function splitCreditBuckets(input: {
  packages: CreditPackageItem[];
  unit: QuotaUnit;
  windowDays: number | null;
  imminentDays?: number | null;
  nowMs?: number;
}): CreditBuckets {
  const nowMs = input.nowMs ?? Date.now();
  const windowDays = normalizeWindowDays(input.windowDays);
  const imminentDays = normalizeImminentDays(input.imminentDays, windowDays);

  let total = 0;
  let imminent = 0;
  let shortTerm = 0;
  let permanent = 0;
  let soonestExpiryDays: number | null = null;

  for (const pkg of input.packages) {
    const remaining = Number.isFinite(pkg.remaining) && pkg.remaining > 0 ? pkg.remaining : 0;
    if (remaining <= 0) continue;
    total += remaining;

    if (windowDays === null) {
      permanent += remaining;
      continue;
    }

    const expiresMs = pkg.expiresAt ? Date.parse(pkg.expiresAt) : Number.NaN;
    if (Number.isFinite(expiresMs)) {
      const daysLeft = Math.max(0, (expiresMs - nowMs) / MS_PER_DAY);
      if (soonestExpiryDays === null || daysLeft < soonestExpiryDays) {
        soonestExpiryDays = Math.ceil(daysLeft * 10) / 10;
      }
      if (imminentDays !== null && daysLeft <= imminentDays) {
        imminent += remaining;
      } else if (daysLeft <= windowDays) {
        shortTerm += remaining;
      } else {
        permanent += remaining;
      }
      continue;
    }

    // Support upstream scalar expiring amount (like CodeArts package_credit_expiring_amount)
    // without fabricating an exact countdown date.
    const expiringPart =
      typeof pkg.expiringRemaining === "number" && Number.isFinite(pkg.expiringRemaining) && pkg.expiringRemaining > 0
        ? Math.min(remaining, pkg.expiringRemaining)
        : 0;
    if (expiringPart > 0) {
      imminent += expiringPart;
      permanent += remaining - expiringPart;
    } else {
      permanent += remaining;
    }
  }

  return {
    total: roundMetric(total),
    imminent: roundMetric(imminent),
    shortTerm: roundMetric(shortTerm),
    permanent: roundMetric(permanent),
    windowDays,
    imminentDays,
    soonestExpiryDays,
    unit: input.unit,
    packages: input.packages,
  };
}

function roundMetric(value: number): number {
  return Math.round(value * 100) / 100;
}

export interface ResetSchedule {
  cycleStartMs: number;
  nextResetMs: number;
}

/**
 * Computes current check-in cycle start and next reset timestamp for a fixed timezone offset and reset hour.
 */
export function computeResetSchedule(rule: QuotaResetRule, nowMs = Date.now()): ResetSchedule {
  const offsetMs = rule.timezoneOffsetMinutes * 60_000;
  const shifted = new Date(nowMs + offsetMs);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth();
  const day = shifted.getUTCDate();

  let boundaryShifted = Date.UTC(year, month, day, rule.resetHour, 0, 0, 0);
  if (nowMs + offsetMs < boundaryShifted) {
    boundaryShifted -= MS_PER_DAY;
  }
  const cycleStartMs = boundaryShifted - offsetMs;
  const nextResetMs = cycleStartMs + MS_PER_DAY;
  return { cycleStartMs, nextResetMs };
}

export function isClaimedInCurrentCycle(
  lastClaimedAt: string | null | undefined,
  rule: QuotaResetRule,
  nowMs = Date.now(),
): boolean {
  if (!lastClaimedAt) return false;
  const claimedMs = Date.parse(lastClaimedAt);
  if (!Number.isFinite(claimedMs)) return false;
  const { cycleStartMs } = computeResetSchedule(rule, nowMs);
  return claimedMs >= cycleStartMs;
}

export function formatResetCountdown(nextResetAt: string | null, nowMs = Date.now()): string {
  if (!nextResetAt) return "";
  const target = Date.parse(nextResetAt);
  if (!Number.isFinite(target)) return "";
  const diff = Math.max(0, target - nowMs);
  if (diff <= 1000) return "即将刷新";
  const totalSeconds = Math.floor(diff / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

export function formatQuotaAmount(value: number, unit: QuotaUnit): string {
  if (!Number.isFinite(value)) return "0";
  if (unit === "usd") return `$${value.toFixed(2)}`;
  if (unit === "tokens") {
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M Token`;
    if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K Token`;
    return `${Math.round(value)} Token`;
  }
  return `${new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 }).format(value)} 积分`;
}

export const quotaClaimBodySchema = z
  .object({
    providerId: z.string().trim().min(1).max(64).optional(),
    all: z.boolean().optional(),
  })
  .refine((val) => val.all === true || Boolean(val.providerId), {
    message: "请指定要领取的平台或选择全部领取",
  });

export const quotaPrefsBodySchema = z
  .object({
    includeInAutoClaim: z.boolean().optional(),
    permanentLockEnabled: z.boolean().optional(),
    markClaimedToday: z.boolean().optional(),
  })
  .refine(
    (val) =>
      val.includeInAutoClaim !== undefined ||
      val.permanentLockEnabled !== undefined ||
      val.markClaimedToday !== undefined,
    { message: "没有要更新的设置项" },
  );

export const quotaSettingsBodySchema = z.object({
  dshHome: z.string().trim().max(2048),
});

export const selectAgentBodySchema = z.object({
  agentId: z.enum(AGENT_IDS),
});
