<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  FolderCog,
  Gift,
  RefreshCw,
  Search,
  TerminalSquare,
  X,
} from "lucide-vue-next";
import {
  formatQuotaAmount,
  formatResetCountdown,
  type AgentId,
  type QuotaProviderSnapshot,
} from "@oh-my-cursor/protocol";
import { QUOTA_GUIDE_STEPS, QUOTA_GUIDE_TERMS } from "../quotaGuide";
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
const copiedCommand = ref("");
let copyTimer = 0;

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
  window.clearTimeout(copyTimer);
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
  const claimed = list.filter((r) => r.outcome === "claimed").length;
  const already = list.filter((r) => r.outcome === "already_claimed").length;
  const skipped = list.filter((r) => r.outcome === "skipped_manual").length;
  const failed = list.filter((r) => r.outcome === "failed").length;
  return { claimed, already, skipped, failed };
});

function formatTime(iso: string | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatDate(iso: string | undefined): string {
  if (!iso) return "无到期日";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "无到期日";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function loginHint(item: QuotaProviderSnapshot): string {
  const login = item.login;
  if (!login || login.status === "none") return "";
  const when = login.expiresAt ? formatDate(login.expiresAt) : "";
  const dated = Boolean(when && when !== "无到期日");
  if (login.status === "expired") return dated ? `登录已于 ${when} 过期` : "登录已过期";
  if (login.renewal === "manual") return dated ? `有效至 ${when} · 不能自动续期` : "已登录 · 不能自动续期";
  if (login.renewal === "auto") return dated ? `有效至 ${when} · 自动续期` : "已登录 · 自动续期";
  return dated ? `有效至 ${when}` : "已登录";
}

function bucketPercent(part: number, total: number): string {
  if (total <= 0 || part <= 0) return "0%";
  return `${Math.max(2, Math.round((part / total) * 100))}%`;
}

function capabilitySummary(item: QuotaProviderSnapshot): string {
  const parts: string[] = [];
  if (item.capabilities.usesExpiryWindow) parts.push("三档分桶");
  else if (item.capabilities.balance) parts.push("支持余额");
  if (item.capabilities.dailyCheckin) {
    parts.push(item.capabilities.autoCheckinExcluded ? "手动领积分" : "每日签到");
  }
  if (item.capabilities.onboardingTasks) parts.push("成长任务");
  if (item.capabilities.permanentLock) parts.push("可锁永久");
  return parts.join(" · ") || "ACP 代理";
}

function countdownFor(item: QuotaProviderSnapshot): string {
  return formatResetCountdown(item.checkin.nextResetAt, nowMs.value);
}

function isSafeHttpsUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

async function copyCommand(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    copiedCommand.value = text;
    window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      if (copiedCommand.value === text) copiedCommand.value = "";
    }, 1600);
  } catch {
    copiedCommand.value = "";
  }
}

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

      <section v-if="showDshConfig" class="dsh-bar" data-testid="dsh-config-bar">
        <div class="dsh-bar-head">
          <label for="dsh-home-input">Jet Hub 数据目录。余额读 <code>jet-hub/cache/balance-readings.json</code></label>
          <span class="muted">留空使用 <code>$DSH_HOME</code>，否则 <code>~/.dsh</code></span>
        </div>
        <form class="dsh-bar-form" @submit.prevent="onSaveDshHome">
          <input
            id="dsh-home-input"
            v-model="dshHomeDraft"
            type="text"
            class="dsh-input"
            placeholder="例如 /Users/you/.dsh（留空使用默认路径）"
            autocomplete="off"
          />
          <button type="submit" class="ghost action-btn">保存并同步</button>
        </form>
        <p v-if="dshNotice" class="ok-text">{{ dshNotice }}</p>
      </section>

      <section class="guide" data-testid="quota-source">
        <div class="guide-head">
          <h2>第一次签到，按这 5 步做</h2>
          <p>顶栏「额度」就是这一页。DSH 的编码对话不管签到，签到用它的插件 Jet Hub。</p>
        </div>
        <p class="guide-now" data-testid="quota-guide-status">
          {{
            quotas.summary?.dshConnected
              ? "已经读到余额文件。看到「今日可领」就可以点「领取」。"
              : "还没读到余额文件。先做完第 1 到第 3 步，再点右上角「刷新同步」。"
          }}
        </p>
        <ol class="guide-steps">
          <li v-for="(step, index) in QUOTA_GUIDE_STEPS" :key="step.title" :data-testid="`quota-guide-step-${index + 1}`">
            <span class="step-no" aria-hidden="true">{{ index + 1 }}</span>
            <div class="step-body">
              <strong>{{ step.title }}</strong>
              <p v-for="(line, lineIndex) in step.body" :key="lineIndex">{{ line }}</p>
              <div v-if="step.commands" class="step-commands">
                <div v-for="command in step.commands" :key="command.text" class="step-command">
                  <span class="command-label">{{ command.label }}</span>
                  <code>{{ command.text }}</code>
                  <button type="button" class="ghost copy-btn" @click="copyCommand(command.text)">
                    {{ copiedCommand === command.text ? "已复制" : "复制" }}
                  </button>
                </div>
              </div>
              <p class="step-done">做完的标志：{{ step.done }}</p>
            </div>
          </li>
        </ol>
        <h3>页面上这些字怎么读</h3>
        <dl class="guide-terms">
          <div v-for="term in QUOTA_GUIDE_TERMS" :key="term.word">
            <dt>{{ term.word }}</dt>
            <dd>{{ term.meaning }}</dd>
          </div>
        </dl>
      </section>

      <section class="summary-strip" aria-label="额度总览指标" data-testid="quotas-summary">
        <div class="metric">
          <span class="metric-label">今日可领积分</span>
          <strong class="metric-value tabular-nums" :class="{ amber: (quotas.summary?.claimableCount ?? 0) > 0 }">
            {{ quotas.summary?.claimableCount ?? 0 }}
            <small>家</small>
          </strong>
          <span class="metric-meta tabular-nums">
            可自动 {{ quotas.summary?.autoClaimableCount ?? 0 }} · 需直达 {{ quotas.summary?.manualClaimableCount ?? 0 }}
          </span>
        </div>

        <div class="metric">
          <span class="metric-label">临期积分预警</span>
          <strong class="metric-value tabular-nums" :class="{ amber: (quotas.summary?.imminentWarningCount ?? 0) > 0 }">
            {{ quotas.summary?.imminentWarningCount ?? 0 }}
            <small>家</small>
          </strong>
          <span class="metric-meta">5 天内到期优先消耗</span>
        </div>

        <div class="metric">
          <span class="metric-label">本机 ACP 代理</span>
          <strong class="metric-value tabular-nums">
            {{ quotas.summary?.readyAcpCount ?? 0 }} / {{ counts.acp }}
          </strong>
          <span class="metric-meta">当前对话：{{ sessionStore.config?.agentId ?? "grok" }}</span>
        </div>

        <div class="metric">
          <span class="metric-label">Jet Hub 快照</span>
          <strong class="metric-value" :class="{ green: quotas.summary?.dshConnected }">
            {{ quotas.summary?.dshConnected ? "已读到余额" : "目录里没有快照" }}
          </strong>
          <span class="metric-meta tabular-nums">只读 jet-hub · {{ formatTime(quotas.summary?.lastSyncedAt) }}</span>
        </div>
      </section>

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

        <div
          v-for="item in visibleProviders"
          :key="item.id"
          class="provider-group"
          :data-testid="`quota-row-${item.id}`"
        >
          <div class="provider-row">
            <div class="col-name">
              <button
                type="button"
                class="expand-btn"
                :aria-expanded="expandedIds.has(item.id)"
                :aria-label="`展开 ${item.label} 详情`"
                @click="toggleExpand(item.id)"
              >
                <ChevronDown v-if="expandedIds.has(item.id)" :size="14" aria-hidden="true" />
                <ChevronRight v-else :size="14" aria-hidden="true" />
              </button>
              <div class="name-stack">
                <div class="name-line">
                  <button type="button" class="name-trigger" @click="toggleExpand(item.id)">
                    {{ item.label }}
                  </button>
                  <span v-if="item.activeAgent" class="meta-accent">当前对话代理</span>
                </div>
                <div class="meta-line">
                  <span class="meta-chunk">{{ item.vendor }}</span>
                  <span class="meta-chunk mono">{{ item.acpCommandHint }}</span>
                  <span v-if="item.category === 'acp_agent'" class="meta-chunk" :class="item.acpInstalled ? 'green' : 'muted'">
                    {{ item.acpInstalled ? "本机 CLI 已就绪" : "本机未检测到 CLI" }}
                  </span>
                  <span v-else-if="item.accountCount > 0" class="meta-chunk tabular-nums">
                    {{ item.accountCount }} 个账号
                  </span>
                </div>
                <div v-if="loginHint(item)" class="login-line" :data-testid="`login-hint-${item.id}`">{{ loginHint(item) }}</div>
              </div>
            </div>

            <div class="col-buckets">
              <template v-if="item.buckets">
                <div class="bucket-top">
                  <strong class="balance-num tabular-nums">{{ formatQuotaAmount(item.buckets.total, item.buckets.unit) }}</strong>
                  <span v-if="item.buckets.soonestExpiryDays !== null" class="meta-warn tabular-nums">
                    最快 {{ item.buckets.soonestExpiryDays }} 天到期
                  </span>
                </div>
                <div v-if="item.buckets.windowDays !== null" class="bucket-bar" aria-hidden="true">
                  <span
                    v-if="item.buckets.imminent > 0"
                    class="bar-seg bar-imminent"
                    :style="{ width: bucketPercent(item.buckets.imminent, item.buckets.total) }"
                  />
                  <span
                    v-if="item.buckets.shortTerm > 0"
                    class="bar-seg bar-short"
                    :style="{ width: bucketPercent(item.buckets.shortTerm, item.buckets.total) }"
                  />
                  <span
                    v-if="item.buckets.permanent > 0"
                    class="bar-seg bar-permanent"
                    :style="{ width: bucketPercent(item.buckets.permanent, item.buckets.total) }"
                  />
                </div>
                <div v-if="item.buckets.windowDays !== null" class="meta-line tabular-nums">
                  <span :class="{ amber: item.buckets.imminent > 0 }">临期 {{ item.buckets.imminent }}</span>
                  <span aria-hidden="true">·</span>
                  <span>短期 {{ item.buckets.shortTerm }}</span>
                  <span aria-hidden="true">·</span>
                  <span>永久 {{ item.buckets.permanent }}</span>
                </div>
                <div v-else class="meta-line">
                  <span>数字来自 jet-hub 快照</span>
                </div>
              </template>
              <template v-else>
                <div class="balance-unlinked">
                  {{ item.category === "acp_agent" ? "不读取该代理的账单。已安装只表示本机能找到命令" : "还没有读到该平台的 Jet Hub 快照" }}
                </div>
                <div class="meta-line">{{ capabilitySummary(item) }}</div>
              </template>
            </div>

            <div class="col-checkin">
              <template v-if="item.checkin.status === 'claimable'">
                <div class="status-line amber">今日可领</div>
                <div class="meta-line tabular-nums">
                  <span v-if="countdownFor(item)">距刷新 {{ countdownFor(item) }}</span>
                  <template v-if="item.checkin.rewardHint">
                    <span aria-hidden="true">·</span>
                    <span>{{ item.checkin.rewardHint }}</span>
                  </template>
                </div>
              </template>
              <template v-else-if="item.checkin.status === 'manual_only'">
                <div class="status-line amber">需手动领取</div>
                <div class="meta-line tabular-nums">
                  <span>验证码限制</span>
                  <template v-if="countdownFor(item)">
                    <span aria-hidden="true">·</span>
                    <span>距刷新 {{ countdownFor(item) }}</span>
                  </template>
                </div>
              </template>
              <template v-else-if="item.checkin.status === 'claimed'">
                <div class="status-line green">今日已领</div>
                <div class="meta-line tabular-nums">
                  <span v-if="countdownFor(item)">距下次刷新 {{ countdownFor(item) }}</span>
                  <template v-if="item.checkin.resetLabel">
                    <span aria-hidden="true">·</span>
                    <span>{{ item.checkin.resetLabel }}</span>
                  </template>
                </div>
              </template>
              <template v-else-if="item.checkin.status === 'unlinked'">
                <div class="status-line muted">未接入</div>
                <div class="meta-line">先在 Jet Hub 登录这个平台</div>
              </template>
              <template v-else>
                <div class="status-line muted">无每日签到</div>
                <div class="meta-line">按账号订阅或按量计费</div>
              </template>
            </div>

            <div class="col-actions">
              <button
                v-if="item.checkin.status === 'claimable'"
                type="button"
                class="row-primary-btn"
                :disabled="quotas.claiming"
                :data-testid="`claim-btn-${item.id}`"
                @click="quotas.claimSingle(item.id)"
              >
                {{ quotas.claimingTarget === item.id ? "领取中…" : "领取" }}
              </button>

              <template v-else-if="item.checkin.status === 'manual_only'">
                <button
                  type="button"
                  class="row-primary-btn"
                  :disabled="quotas.claiming"
                  :data-testid="`claim-btn-${item.id}`"
                  @click="quotas.claimSingle(item.id)"
                >
                  {{ quotas.claimingTarget === item.id ? "领取中…" : "交给插件" }}
                </button>
                <a
                  v-if="isSafeHttpsUrl(item.claimUrl)"
                  :href="item.claimUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="ghost row-btn"
                >
                  <span>直达</span>
                  <ArrowUpRight :size="13" aria-hidden="true" />
                </a>
                <button
                  type="button"
                  class="ghost row-btn"
                  :data-testid="`mark-claimed-${item.id}`"
                  @click="quotas.updatePrefs(item.id, { markClaimedToday: true })"
                >
                  <Check :size="13" aria-hidden="true" />
                  <span>标记已领</span>
                </button>
              </template>

              <template v-else-if="item.checkin.status === 'claimed'">
                <button
                  type="button"
                  class="ghost row-btn muted-btn"
                  :data-testid="`unmark-claimed-${item.id}`"
                  @click="quotas.updatePrefs(item.id, { markClaimedToday: false })"
                >
                  撤销标记
                </button>
              </template>

              <a
                v-else-if="isSafeHttpsUrl(item.claimUrl)"
                :href="item.claimUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="ghost row-btn"
              >
                <span>控制台</span>
                <ArrowUpRight :size="13" aria-hidden="true" />
              </a>
            </div>
          </div>

          <div v-if="expandedIds.has(item.id)" class="provider-detail" :data-testid="`quota-detail-${item.id}`">
            <div class="detail-grid">
              <div class="detail-info">
                <p class="detail-note">{{ item.note }}</p>
                <div class="meta-line">
                  <span>数据来源：{{ item.connectionSource === "dsh_bridge" ? "读到 jet-hub 快照" : item.connectionSource === "acp_probe" ? "本机已安装该 ACP 命令" : "仅平台目录，没有快照" }}</span>
                  <template v-if="item.checkin.resetLabel">
                    <span aria-hidden="true">·</span>
                    <span>{{ item.checkin.resetLabel }}</span>
                  </template>
                </div>
                <p v-if="item.checkin.lastMessage" class="detail-receipt">最近回执：{{ item.checkin.lastMessage }}</p>

                <div v-if="item.buckets && item.buckets.packages.length > 0" class="pkg-table">
                  <div class="pkg-head">
                    <span>资源包</span>
                    <span class="col-right">剩余</span>
                    <span class="col-right">到期日</span>
                  </div>
                  <div v-for="pkg in item.buckets.packages" :key="pkg.id" class="pkg-row tabular-nums">
                    <span>{{ pkg.label }}</span>
                    <span class="col-right">{{ formatQuotaAmount(pkg.remaining, item.buckets.unit) }}</span>
                    <span class="col-right muted">{{ formatDate(pkg.expiresAt) }}</span>
                  </div>
                </div>
              </div>

              <div class="detail-controls">
                <label
                  v-if="item.capabilities.dailyCheckin && !item.capabilities.autoCheckinExcluded"
                  class="pref-toggle"
                >
                  <input
                    type="checkbox"
                    :checked="item.prefs.includeInAutoClaim"
                    @change="quotas.updatePrefs(item.id, { includeInAutoClaim: ($event.target as HTMLInputElement).checked })"
                  />
                  <span>参与顶部「一键领取全部」</span>
                </label>

                <label v-if="item.capabilities.permanentLock" class="pref-toggle">
                  <input
                    type="checkbox"
                    :checked="item.prefs.permanentLockEnabled"
                    :data-testid="`lock-permanent-${item.id}`"
                    @change="quotas.updatePrefs(item.id, { permanentLockEnabled: ($event.target as HTMLInputElement).checked })"
                  />
                  <span>锁定永久积分（仅消耗 15 天内临期与短期积分）</span>
                </label>

                <div class="detail-actions">
                  <button
                    type="button"
                    class="ghost action-btn"
                    :disabled="item.activeAgent || switchingAgent === item.acpAgentId"
                    :data-testid="`switch-acp-${item.id}`"
                    @click="onSwitchAcpAgent(item.acpAgentId)"
                  >
                    <TerminalSquare :size="14" aria-hidden="true" />
                    <span>
                      {{
                        item.activeAgent
                          ? "已是当前对话 ACP 代理"
                          : switchingAgent === item.acpAgentId
                            ? "切换中…"
                            : `切换为 ${item.acpAgentId.toUpperCase()} ACP 对话`
                      }}
                    </span>
                  </button>

                  <a
                    v-if="isSafeHttpsUrl(item.claimUrl)"
                    :href="item.claimUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="ghost action-btn"
                  >
                    <span>打开官网页面</span>
                    <ArrowUpRight :size="14" aria-hidden="true" />
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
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

.guide {
  padding: 16px;
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider);
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.guide-head h2,
.guide h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.guide-head p,
.guide p,
.guide dd {
  margin: 0;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.55;
}

.guide-now {
  margin: 0;
  padding: 8px 10px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--amber) 12%, transparent);
  color: var(--text);
  font-size: 13px;
}

.guide-steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.guide-steps > li {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}

.step-no {
  flex: 0 0 22px;
  width: 22px;
  height: 22px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-divider);
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}

.step-body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.step-body strong {
  font-size: 13px;
}

.step-commands {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.step-command {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 8px;
  border: 1px solid var(--bg-divider);
  border-radius: 6px;
}

.command-label {
  color: var(--text-secondary);
  font-size: 12px;
}

.step-command code {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text);
}

.copy-btn {
  margin-left: auto;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--bg-divider);
  border-radius: 6px;
  font-size: 12px;
}

.step-done {
  color: var(--text);
}

.guide-terms {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.guide-terms div {
  display: grid;
  grid-template-columns: 9.5em 1fr;
  gap: 8px;
}

.guide-terms dt {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

@media (max-width: 720px) {
  .guide-terms div {
    grid-template-columns: 1fr;
    gap: 2px;
  }
}

.dsh-bar {
  padding: 14px 16px;
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider);
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dsh-bar-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 12.5px;
  color: var(--text-secondary);
}

.dsh-bar-head code {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text);
}

.dsh-bar-form {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dsh-input {
  flex: 1;
  min-width: 0;
  height: 34px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--bg-divider);
  background: var(--bg-main);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12.5px;
}

.ok-text {
  margin: 0;
  font-size: 12.5px;
  color: var(--green);
}

.summary-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider);
  border-radius: 8px;
  overflow: hidden;
}

.metric {
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.metric + .metric {
  border-left: 1px solid var(--bg-divider);
}

.metric-label {
  font-size: 12px;
  color: var(--text-secondary);
}

.metric-value {
  font-size: 20px;
  font-weight: 600;
  color: var(--text);
  line-height: 1.25;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.metric-value small {
  font-size: 12.5px;
  font-weight: 400;
  color: var(--text-secondary);
  margin-left: 2px;
}

.metric-meta {
  font-size: 12px;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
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
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
  border-top: 1px solid var(--bg-divider);
  padding-top: 8px;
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

.table-head,
.provider-row {
  display: grid;
  grid-template-columns: minmax(260px, 1.35fr) minmax(220px, 1.15fr) minmax(210px, 1.05fr) minmax(150px, auto);
  align-items: center;
  gap: 14px;
  padding: 10px 14px;
}

.table-head {
  font-size: 12px;
  color: var(--text-muted);
  border-bottom: 1px solid var(--bg-divider);
  background: rgba(255, 255, 255, 0.015);
}

.provider-group + .provider-group {
  border-top: 1px solid var(--bg-divider);
}

.provider-row {
  min-height: 60px;
  transition: background-color 120ms ease;
}

.provider-row:hover {
  background: rgba(255, 255, 255, 0.02);
}

.col-name {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
}

.expand-btn {
  width: 22px;
  height: 22px;
  margin-top: 1px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.expand-btn:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.name-stack {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.name-line {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.name-trigger {
  border: 0;
  background: transparent;
  padding: 0;
  color: var(--text);
  font-size: 13.5px;
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.name-trigger:hover {
  color: var(--accent-strong);
}

.meta-accent {
  font-size: 11.5px;
  color: var(--accent-strong);
  white-space: nowrap;
}

.meta-warn {
  font-size: 11.5px;
  color: var(--amber);
  white-space: nowrap;
}

.meta-line {
  display: flex;
  align-items: center;
  column-gap: 0;
  row-gap: 2px;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.45;
}

.meta-chunk {
  display: inline-flex;
  align-items: center;
}

.meta-chunk + .meta-chunk::before {
  content: "·";
  margin: 0 5px;
  color: var(--text-muted);
}

.mono {
  font-family: var(--font-mono);
  font-size: 11.5px;
}

.col-buckets {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.bucket-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.balance-num {
  font-family: var(--font-mono);
  font-size: 13.5px;
  font-weight: 600;
  color: var(--text);
}

.balance-unlinked {
  font-size: 12.5px;
  color: var(--text-secondary);
}

.bucket-bar {
  height: 4px;
  width: 100%;
  background: rgba(255, 255, 255, 0.06);
  border-radius: 2px;
  overflow: hidden;
  display: flex;
  gap: 1px;
}

.bar-seg {
  display: block;
  height: 100%;
}

.bar-imminent {
  background: var(--amber);
}

.bar-short {
  background: var(--accent);
}

.bar-permanent {
  background: rgba(236, 238, 242, 0.35);
}

.col-checkin {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.login-line {
  display: block;
  min-width: 0;
  max-width: 100%;
  font-size: 12px;
  color: var(--text-muted);
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.status-line {
  font-size: 13px;
  font-weight: 500;
}

.col-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
}

.col-right {
  text-align: right;
}

.row-primary-btn {
  height: 30px;
  padding: 0 12px;
  border: 1px solid rgba(94, 162, 255, 0.38);
  border-radius: 6px;
  background: var(--accent-soft);
  color: var(--accent-strong);
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  transition: background-color 120ms ease, color 120ms ease;
}

.row-primary-btn:hover:not(:disabled) {
  background: rgba(94, 162, 255, 0.24);
  color: var(--text);
}

.row-btn {
  height: 30px;
  padding: 0 9px;
  font-size: 12.5px;
  border: 1px solid var(--bg-divider);
}

.muted-btn {
  color: var(--text-muted);
}

.provider-detail {
  padding: 14px 16px 16px 44px;
  border-top: 1px solid var(--bg-divider);
  background: rgba(0, 0, 0, 0.16);
}

.detail-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(240px, 1fr);
  gap: 20px;
  align-items: start;
}

.detail-info {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.detail-note {
  margin: 0;
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.55;
}

.detail-receipt {
  margin: 0;
  font-size: 12.5px;
  color: var(--text);
}

.pkg-table {
  margin-top: 4px;
  border-top: 1px solid var(--bg-divider);
  padding-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.pkg-head,
.pkg-row {
  display: grid;
  grid-template-columns: minmax(0, 1.3fr) minmax(90px, 0.8fr) minmax(90px, 0.8fr);
  gap: 8px;
  font-size: 12px;
}

.pkg-head {
  color: var(--text-muted);
}

.pkg-row {
  color: var(--text-secondary);
  font-family: var(--font-mono);
}

.detail-controls {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.pref-toggle {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 12.5px;
  color: var(--text-secondary);
  cursor: pointer;
}

.pref-toggle input {
  margin-top: 2px;
}

.detail-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 2px;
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

.muted {
  color: var(--text-muted);
}

@media (max-width: 960px) {
  .summary-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .metric:nth-child(3) {
    border-left: 0;
  }

  .metric:nth-child(n + 3) {
    border-top: 1px solid var(--bg-divider);
  }

  .table-head {
    display: none;
  }

  .provider-row {
    grid-template-columns: 1fr;
    gap: 10px;
  }

  .col-actions {
    justify-content: flex-start;
  }

  .detail-grid {
    grid-template-columns: 1fr;
  }
}
</style>
