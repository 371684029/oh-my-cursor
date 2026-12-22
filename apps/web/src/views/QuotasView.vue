<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { FolderCog, Gift, RefreshCw, Search, X } from "lucide-vue-next";
import type { AgentId } from "@oh-my-cursor/protocol";
import DshHomeModal from "../components/quotas/DshHomeModal.vue";
import QuotaGuidePanel from "../components/quotas/QuotaGuidePanel.vue";
import QuotaProviderCard from "../components/quotas/QuotaProviderCard.vue";
import QuotaSummaryBar from "../components/quotas/QuotaSummaryBar.vue";
import { useQuotasStore } from "../stores/quotas";
import { useSessionStore } from "../stores/session";

type FilterMode = "all" | "claimable" | "acp" | "imminent";

const route = useRoute();
const router = useRouter();
const quotas = useQuotasStore();
const sessionStore = useSessionStore();

const filter = ref<FilterMode>(parseFilter(route.query.filter));
const search = ref("");
const expandedIds = ref<Set<string>>(new Set());
const nowMs = ref(Date.now());
const showDshConfig = ref(false);
const dshHomeDraft = ref("");
const dshNotice = ref("");
const switchingAgent = ref<AgentId | null>(null);
let tickTimer = 0;

function parseFilter(raw: unknown): FilterMode {
  if (raw === "claimable" || raw === "acp" || raw === "imminent") return raw;
  return "all";
}

watch(
  () => route.query.filter,
  (next) => {
    filter.value = parseFilter(next);
  },
);

watch(
  () => quotas.summary?.dshHome,
  (val) => {
    if (val !== undefined && !showDshConfig.value) {
      dshHomeDraft.value = val;
    }
  },
  { immediate: true },
);

onMounted(() => {
  void quotas.load();
  tickTimer = window.setInterval(() => {
    nowMs.value = Date.now();
  }, 1000);
});

onUnmounted(() => {
  window.clearInterval(tickTimer);
});

function setFilter(next: FilterMode): void {
  filter.value = next;
  const query = next === "all" ? {} : { filter: next };
  void router.replace({ path: "/quotas", query });
}

function toggleExpand(id: string): void {
  const next = new Set(expandedIds.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expandedIds.value = next;
}

const counts = computed(() => {
  const list = quotas.providers;
  return {
    all: list.length,
    claimable: list.filter((p) => p.checkin.status === "claimable" || p.checkin.status === "manual_only").length,
    acp: list.filter((p) => p.category === "acp_agent").length,
    imminent: list.filter((p) => (p.buckets?.imminent ?? 0) > 0).length,
  };
});

const visibleProviders = computed(() => {
  const needle = search.value.trim().toLowerCase();
  return quotas.providers.filter((item) => {
    if (filter.value === "claimable" && item.checkin.status !== "claimable" && item.checkin.status !== "manual_only") {
      return false;
    }
    if (filter.value === "acp" && item.category !== "acp_agent") {
      return false;
    }
    if (filter.value === "imminent" && (item.buckets?.imminent ?? 0) <= 0) {
      return false;
    }
    if (!needle) return true;
    return (
      item.label.toLowerCase().includes(needle) ||
      item.vendor.toLowerCase().includes(needle) ||
      item.id.toLowerCase().includes(needle) ||
      item.acpCommandHint.toLowerCase().includes(needle) ||
      item.note.toLowerCase().includes(needle)
    );
  });
});

const batchSummary = computed(() => {
  const list = quotas.lastBatchResults;
  if (list.length === 0) return null;
  return {
    claimed: list.filter((r) => r.outcome === "claimed").length,
    already: list.filter((r) => r.outcome === "already_claimed").length,
    skipped: list.filter((r) => r.outcome === "skipped_manual").length,
    failed: list.filter((r) => r.outcome === "failed").length,
  };
});

async function onSaveDshHome(): Promise<void> {
  dshNotice.value = "";
  const ok = await quotas.saveDshHome(dshHomeDraft.value);
  if (ok) {
    dshNotice.value = "快照目录已保存，已重新读取余额缓存";
  }
}

async function onSwitchAcpAgent(agentId: AgentId): Promise<void> {
  switchingAgent.value = agentId;
  try {
    await sessionStore.selectAgent(agentId);
    await quotas.load();
    await router.push("/");
  } finally {
    switchingAgent.value = null;
  }
}
</script>

<template>
  <main class="quotas-page" data-testid="quotas-page">
    <div class="quotas-shell">
      <header class="page-head">
        <div class="head-copy">
          <h1>平台额度与积分</h1>
          <p class="subtitle">按下面 5 步做完，再点「领取」。登录在 Jet Hub 里，本页不收密码。</p>
        </div>
        <div class="head-actions">
          <button
            type="button"
            class="ghost action-btn"
            data-testid="toggle-dsh-config"
            @click="showDshConfig = !showDshConfig"
          >
            <FolderCog :size="14" aria-hidden="true" />
            <span>快照目录</span>
          </button>
          <button
            type="button"
            class="ghost action-btn"
            :disabled="quotas.refreshing"
            data-testid="refresh-quotas"
            @click="quotas.refresh()"
          >
            <RefreshCw :size="14" :class="{ spin: quotas.refreshing }" aria-hidden="true" />
            <span>{{ quotas.refreshing ? "同步中…" : "刷新同步" }}</span>
          </button>
          <button
            type="button"
            class="send action-btn"
            :disabled="quotas.claiming || quotas.autoClaimableCount === 0"
            data-testid="claim-all-btn"
            @click="quotas.claimAll()"
          >
            <Gift :size="14" aria-hidden="true" />
            <span class="tabular-nums">
              {{
                quotas.claimingTarget === "__all__"
                  ? "顺序领取中…"
                  : quotas.autoClaimableCount > 0
                    ? `一键领取全部 (${quotas.autoClaimableCount})`
                    : "自动渠道已领完"
              }}
            </span>
          </button>
        </div>
      </header>

      <DshHomeModal
        v-if="showDshConfig"
        :draft="dshHomeDraft"
        :notice="dshNotice"
        @update:draft="dshHomeDraft = $event"
        @save="onSaveDshHome"
      />

      <QuotaGuidePanel :dsh-connected="Boolean(quotas.summary?.dshConnected)" />

      <QuotaSummaryBar
        :summary="quotas.summary"
        :acp-count="counts.acp"
        :active-agent-id="sessionStore.config?.agentId ?? 'grok'"
      />

      <section v-if="quotas.error" class="alert-bar error" role="alert">
        <span>{{ quotas.error }}</span>
      </section>

      <section v-if="batchSummary" class="receipt-panel" data-testid="claim-receipt">
        <div class="receipt-head">
          <span class="receipt-title tabular-nums">
            顺序领取回执：新领取 {{ batchSummary.claimed }} · 已领 {{ batchSummary.already }} · 跳过 {{ batchSummary.skipped }}
            <template v-if="batchSummary.failed > 0"> · 失败 {{ batchSummary.failed }}</template>
          </span>
          <button type="button" class="icon-btn" aria-label="关闭领取回执" @click="quotas.clearBatchResults()">
            <X :size="14" aria-hidden="true" />
          </button>
        </div>
        <ul class="receipt-list">
          <li v-for="res in quotas.lastBatchResults" :key="res.providerId" class="receipt-row">
            <span class="receipt-name">{{ res.label }}</span>
            <span
              class="receipt-outcome"
              :class="{
                green: res.outcome === 'claimed' || res.outcome === 'already_claimed',
                amber: res.outcome === 'skipped_manual',
                red: res.outcome === 'failed',
              }"
            >
              {{
                res.outcome === "claimed"
                  ? "已领取"
                  : res.outcome === "already_claimed"
                    ? "本周期已领"
                    : res.outcome === "skipped_manual"
                      ? "已跳过（需人工）"
                      : res.outcome === "unsupported"
                        ? "无签到"
                        : "失败"
              }}
            </span>
            <span class="receipt-msg">{{ res.message }}</span>
          </li>
        </ul>
      </section>

      <section class="toolbar" aria-label="筛选与搜索">
        <div class="segmented" role="tablist" aria-label="平台筛选">
          <button
            type="button"
            role="tab"
            :aria-selected="filter === 'all'"
            class="seg-btn"
            :class="{ active: filter === 'all' }"
            data-testid="filter-all"
            @click="setFilter('all')"
          >
            全部 <span class="tabular-nums">{{ counts.all }}</span>
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="filter === 'claimable'"
            class="seg-btn"
            :class="{ active: filter === 'claimable' }"
            data-testid="filter-claimable"
            @click="setFilter('claimable')"
          >
            今日可领 <span class="tabular-nums">{{ counts.claimable }}</span>
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="filter === 'acp'"
            class="seg-btn"
            :class="{ active: filter === 'acp' }"
            data-testid="filter-acp"
            @click="setFilter('acp')"
          >
            ACP 代理 <span class="tabular-nums">{{ counts.acp }}</span>
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="filter === 'imminent'"
            class="seg-btn"
            :class="{ active: filter === 'imminent' }"
            data-testid="filter-imminent"
            @click="setFilter('imminent')"
          >
            临期预警 <span class="tabular-nums">{{ counts.imminent }}</span>
          </button>
        </div>

        <label class="search-box">
          <Search :size="14" class="search-icon" aria-hidden="true" />
          <input
            v-model="search"
            type="search"
            class="search-input"
            placeholder="搜索平台、厂商或 ACP 命令…"
            aria-label="搜索平台"
            data-testid="quotas-search"
          />
        </label>
      </section>

      <section v-if="quotas.loading && quotas.providers.length === 0" class="skeleton-list" aria-busy="true">
        <div v-for="idx in 6" :key="idx" class="skeleton-row" />
      </section>

      <section v-else-if="visibleProviders.length === 0" class="empty-state" data-testid="quotas-empty">
        <p class="empty-title">当前筛选条件下没有匹配的平台</p>
        <p class="empty-desc">
          {{ filter === "imminent" ? "目前没有 5 天内即将到期的积分包，可在配置本机 DSH 目录后自动检测。" : "尝试清空关键词或切换回「全部」查看 16 家平台。" }}
        </p>
        <button type="button" class="ghost action-btn" @click="setFilter('all'); search = ''">查看全部平台</button>
      </section>

      <section v-else class="provider-table" data-testid="quotas-list">
        <div class="table-head" aria-hidden="true">
          <span>平台与 ACP 链路</span>
          <span>额度与到期分桶</span>
          <span>积分领取与倒计时</span>
          <span class="col-right">操作</span>
        </div>

        <QuotaProviderCard
          v-for="item in visibleProviders"
          :key="item.id"
          :item="item"
          :expanded="expandedIds.has(item.id)"
          :now-ms="nowMs"
          :claiming="quotas.claiming"
          :claiming-target="quotas.claimingTarget"
          :switching-agent="switchingAgent"
          @toggle="toggleExpand"
          @claim="quotas.claimSingle($event)"
          @update-prefs="(id, patch) => quotas.updatePrefs(id, patch)"
          @switch-agent="onSwitchAcpAgent"
        />
      </section>
    </div>
  </main>
</template>

<style scoped>
.quotas-page {
  flex: 1;
  min-height: 0;
  overflow: auto;
  background: var(--bg-main);
}

.quotas-shell {
  max-width: 1180px;
  margin: 0 auto;
  padding: 24px 24px 48px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.head-copy {
  min-width: 0;
  flex: 1;
}

.head-copy h1 {
  margin: 0 0 4px;
  font-size: 19px;
  font-weight: 600;
  color: var(--text);
  letter-spacing: 0.005em;
}

.subtitle {
  margin: 0;
  color: var(--text-secondary);
  font-size: 13px;
}

.head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.action-btn {
  height: 34px;
  padding: 0 12px;
  border: 1px solid var(--bg-divider);
  border-radius: 7px;
}

.send.action-btn {
  border-color: transparent;
}

.spin {
  animation: spin 900ms linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.alert-bar {
  padding: 10px 14px;
  border-radius: 8px;
  font-size: 13px;
  border: 1px solid rgba(248, 113, 113, 0.3);
  background: rgba(248, 113, 113, 0.08);
  color: var(--red);
}

.receipt-panel {
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider);
  border-radius: 8px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.receipt-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.receipt-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--text);
}

.receipt-list {
  list-style: none;
  margin: 0;
  padding: 8px 0 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
  border-top: 1px solid var(--bg-divider);
}

.receipt-row {
  display: flex;
  align-items: baseline;
  gap: 10px;
  font-size: 12.5px;
}

.receipt-name {
  min-width: 120px;
  color: var(--text);
  font-weight: 500;
}

.receipt-outcome {
  min-width: 104px;
  font-size: 12px;
}

.receipt-msg {
  color: var(--text-secondary);
  min-width: 0;
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.segmented {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider);
  border-radius: 7px;
}

.seg-btn {
  height: 28px;
  padding: 0 11px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12.5px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  transition: background-color 120ms ease, color 120ms ease;
}

.seg-btn:hover {
  color: var(--text);
}

.seg-btn.active {
  background: var(--bg-active);
  color: var(--text);
  font-weight: 500;
}

.search-box {
  position: relative;
  display: flex;
  align-items: center;
  width: min(300px, 100%);
}

.search-icon {
  position: absolute;
  left: 10px;
  color: var(--text-muted);
  pointer-events: none;
}

.search-input {
  width: 100%;
  height: 34px;
  padding: 0 10px 0 30px;
  border: 1px solid var(--bg-divider);
  border-radius: 7px;
  background: var(--bg-elevated);
  color: var(--text);
  font-size: 13px;
}

.search-input::placeholder {
  color: var(--text-muted);
}

.provider-table {
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider);
  border-radius: 8px;
  overflow: hidden;
}

.table-head {
  display: grid;
  grid-template-columns: minmax(260px, 1.35fr) minmax(220px, 1.15fr) minmax(210px, 1.05fr) minmax(150px, auto);
  align-items: center;
  gap: 14px;
  padding: 10px 14px;
  font-size: 12px;
  color: var(--text-muted);
  border-bottom: 1px solid var(--bg-divider);
  background: rgba(255, 255, 255, 0.015);
}

.col-right {
  text-align: right;
}

.skeleton-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.skeleton-row {
  height: 60px;
  border-radius: 8px;
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider);
  opacity: 0.6;
}

.empty-state {
  padding: 40px 20px;
  text-align: center;
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider);
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.empty-title {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--text);
}

.empty-desc {
  margin: 0 0 6px;
  font-size: 13px;
  color: var(--text-secondary);
}

.green {
  color: var(--green);
}

.amber {
  color: var(--amber);
}

.red {
  color: var(--red);
}

@media (max-width: 960px) {
  .table-head {
    display: none;
  }
}
</style>
