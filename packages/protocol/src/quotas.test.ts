import { describe, expect, it } from "vitest";
import {
  computeResetSchedule,
  formatQuotaAmount,
  formatResetCountdown,
  getQuotaCapabilities,
  getQuotaProvider,
  isClaimedInCurrentCycle,
  normalizeImminentDays,
  normalizeWindowDays,
  QUOTA_PROVIDERS,
  splitCreditBuckets,
} from "./quotas.js";

describe("QUOTA_PROVIDERS registry invariants", () => {
  it("defaults unknown providers to all capabilities disabled", () => {
    expect(getQuotaCapabilities("unknown-provider")).toEqual({
      balance: false,
      dailyCheckin: false,
      onboardingTasks: false,
      creditPackages: false,
      usesExpiryWindow: false,
      permanentLock: false,
      autoCheckinExcluded: false,
    });
  });

  it("keeps unique IDs, valid https claim URLs, and aligned expiry/package flags", () => {
    const ids = new Set<string>();
    for (const provider of QUOTA_PROVIDERS) {
      expect(ids.has(provider.id)).toBe(false);
      ids.add(provider.id);
      if (provider.claimUrl) {
        const parsed = new URL(provider.claimUrl);
        expect(parsed.protocol).toBe("https:");
      }
      if (provider.capabilities.usesExpiryWindow) {
        expect(provider.capabilities.creditPackages).toBe(true);
      }
      if (provider.capabilities.dailyCheckin) {
        expect(provider.resetRule).toBeDefined();
      }
    }
    expect(getQuotaProvider("zcode")?.capabilities.autoCheckinExcluded).toBe(true);
    expect(getQuotaProvider("codearts")?.capabilities.permanentLock).toBe(false);
    expect(getQuotaProvider("buddy")?.capabilities.permanentLock).toBe(true);
    expect(getQuotaProvider("qoder")?.resetRule?.resetHour).toBe(10);
  });
});

describe("expiry bucketing logic", () => {
  it("never coerces null or undefined windowDays into 0", () => {
    expect(normalizeWindowDays(null)).toBeNull();
    expect(normalizeWindowDays(undefined)).toBeNull();
    expect(normalizeWindowDays("")).toBeNull();
    expect(normalizeWindowDays(15)).toBe(15);
    expect(normalizeImminentDays(5, 15)).toBe(5);
    expect(normalizeImminentDays(20, 15)).toBe(15);
    expect(normalizeImminentDays(undefined, 15)).toBe(15);
    expect(normalizeImminentDays(5, null)).toBeNull();
  });

  it("splits packages into imminent (<=5d), shortTerm (5-15d), and permanent (>15d or undated)", () => {
    const nowMs = Date.parse("2026-12-09T00:00:00.000Z");
    const buckets = splitCreditBuckets({
      nowMs,
      unit: "credits",
      windowDays: 15,
      imminentDays: 5,
      packages: [
        { id: "p1", label: "签到包", remaining: 120, expiresAt: "2026-12-11T12:00:00.000Z" },
        { id: "p2", label: "活动包", remaining: 300, expiresAt: "2026-12-19T00:00:00.000Z" },
        { id: "p3", label: "长期包", remaining: 800, expiresAt: "2027-02-01T00:00:00.000Z" },
        { id: "p4", label: "永久包", remaining: 500 },
      ],
    });
    expect(buckets.imminent).toBe(120);
    expect(buckets.shortTerm).toBe(300);
    expect(buckets.permanent).toBe(1300);
    expect(buckets.total).toBe(1720);
    expect(buckets.soonestExpiryDays).toBe(2.5);
  });

  it("splits CodeArts-style scalar expiringRemaining without fabricating a date countdown", () => {
    const nowMs = Date.parse("2026-12-09T00:00:00.000Z");
    const buckets = splitCreditBuckets({
      nowMs,
      unit: "credits",
      windowDays: 15,
      imminentDays: 5,
      packages: [{ id: "gift", label: "赠送积分包", remaining: 2500, expiringRemaining: 400 }],
    });
    expect(buckets.imminent).toBe(400);
    expect(buckets.permanent).toBe(2100);
    expect(buckets.total).toBe(2500);
    expect(buckets.soonestExpiryDays).toBeNull();
  });
});

describe("daily reset cycle and formatting", () => {
  it("computes UTC+8 10:00 reset boundaries accurately across before/after 10am", () => {
    const rule = { timezoneOffsetMinutes: 480, resetHour: 10, label: "每日 10:00" };
    // 2026-12-09 09:30 UTC+8 -> cycle started 2026-12-08 10:00 UTC+8
    const before10 = Date.parse("2026-12-09T01:30:00.000Z");
    const schedBefore = computeResetSchedule(rule, before10);
    expect(new Date(schedBefore.cycleStartMs).toISOString()).toBe("2026-12-08T02:00:00.000Z");
    expect(new Date(schedBefore.nextResetMs).toISOString()).toBe("2026-12-09T02:00:00.000Z");
    expect(isClaimedInCurrentCycle("2026-12-08T03:00:00.000Z", rule, before10)).toBe(true);

    // 2026-12-09 10:05 UTC+8 -> new cycle started 2026-12-09 10:00 UTC+8
    const after10 = Date.parse("2026-12-09T02:05:00.000Z");
    expect(isClaimedInCurrentCycle("2026-12-08T03:00:00.000Z", rule, after10)).toBe(false);
    expect(isClaimedInCurrentCycle("2026-12-09T02:01:00.000Z", rule, after10)).toBe(true);
  });

  it("formats countdown and quota amounts cleanly", () => {
    const now = Date.parse("2026-12-09T00:00:00.000Z");
    expect(formatResetCountdown("2026-12-09T02:05:09.000Z", now)).toBe("02:05:09");
    expect(formatQuotaAmount(1250, "credits")).toBe("1,250 积分");
    expect(formatQuotaAmount(5_500_000, "tokens")).toBe("5.50M Token");
    expect(formatQuotaAmount(18.5, "usd")).toBe("$18.50");
  });
});
