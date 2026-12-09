import { computed, ref } from "vue";
import { defineStore } from "pinia";
import type { QuotaClaimItemResult, QuotasOverviewResponse } from "@oh-my-cursor/protocol";
import { ApiError, claimQuotas, getQuotas, patchQuotaPrefs, putQuotaSettings, refreshQuotas } from "../api";

export const useQuotasStore = defineStore("quotas", () => {
  const overview = ref<QuotasOverviewResponse | null>(null);
  const loading = ref(false);
  const refreshing = ref(false);
  const claiming = ref(false);
  const claimingTarget = ref<string | null>(null);
  const error = ref("");
  const lastBatchResults = ref<QuotaClaimItemResult[]>([]);

  const providers = computed(() => overview.value?.providers ?? []);
  const summary = computed(() => overview.value?.summary ?? null);
  const claimableCount = computed(() => overview.value?.summary.claimableCount ?? 0);
  const autoClaimableCount = computed(() => overview.value?.summary.autoClaimableCount ?? 0);

  async function load(): Promise<void> {
    if (loading.value) return;
    loading.value = true;
    error.value = "";
    try {
      overview.value = await getQuotas();
    } catch (caught) {
      error.value = caught instanceof ApiError ? caught.message : "加载额度数据失败";
    } finally {
      loading.value = false;
    }
  }

  async function refresh(): Promise<void> {
    if (refreshing.value) return;
    refreshing.value = true;
    error.value = "";
    try {
      overview.value = await refreshQuotas();
    } catch (caught) {
      error.value = caught instanceof ApiError ? caught.message : "刷新同步失败";
    } finally {
      refreshing.value = false;
    }
  }

  async function claimSingle(providerId: string): Promise<QuotaClaimItemResult[]> {
    if (claiming.value) return [];
    claiming.value = true;
    claimingTarget.value = providerId;
    error.value = "";
    try {
      const response = await claimQuotas({ providerId });
      overview.value = response.overview;
      lastBatchResults.value = response.results;
      return response.results;
    } catch (caught) {
      error.value = caught instanceof ApiError ? caught.message : "领取失败";
      return [];
    } finally {
      claiming.value = false;
      claimingTarget.value = null;
    }
  }

  async function claimAll(): Promise<QuotaClaimItemResult[]> {
    if (claiming.value) return [];
    claiming.value = true;
    claimingTarget.value = "__all__";
    error.value = "";
    try {
      const response = await claimQuotas({ all: true });
      overview.value = response.overview;
      lastBatchResults.value = response.results;
      return response.results;
    } catch (caught) {
      error.value = caught instanceof ApiError ? caught.message : "一键领取失败";
      return [];
    } finally {
      claiming.value = false;
      claimingTarget.value = null;
    }
  }

  async function updatePrefs(
    providerId: string,
    patch: { includeInAutoClaim?: boolean; permanentLockEnabled?: boolean; markClaimedToday?: boolean },
  ): Promise<void> {
    error.value = "";
    try {
      overview.value = await patchQuotaPrefs(providerId, patch);
    } catch (caught) {
      error.value = caught instanceof ApiError ? caught.message : "更新偏好失败";
    }
  }

  async function saveDshHome(dshHome: string): Promise<boolean> {
    error.value = "";
    try {
      overview.value = await putQuotaSettings(dshHome);
      return true;
    } catch (caught) {
      error.value = caught instanceof ApiError ? caught.message : "保存 DSH 目录失败";
      return false;
    }
  }

  function clearBatchResults(): void {
    lastBatchResults.value = [];
  }

  return {
    overview,
    providers,
    summary,
    loading,
    refreshing,
    claiming,
    claimingTarget,
    error,
    lastBatchResults,
    claimableCount,
    autoClaimableCount,
    load,
    refresh,
    claimSingle,
    claimAll,
    updatePrefs,
    saveDshHome,
    clearBatchResults,
  };
});
