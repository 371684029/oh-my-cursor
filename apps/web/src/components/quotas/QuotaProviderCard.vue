<script setup lang="ts">
import { ArrowUpRight, Check, ChevronDown, ChevronRight, TerminalSquare } from "lucide-vue-next";
import {
  formatQuotaAmount,
  formatResetCountdown,
  type AgentId,
  type QuotaProviderSnapshot,
} from "@oh-my-cursor/protocol";

const props = defineProps<{
  item: QuotaProviderSnapshot;
  expanded: boolean;
  nowMs: number;
  claiming: boolean;
  claimingTarget: string | null;
  switchingAgent: AgentId | null;
}>();

const emit = defineEmits<{
  (e: "toggle", id: string): void;
  (e: "claim", id: string): void;
  (e: "updatePrefs", id: string, patch: { includeInAutoClaim?: boolean; permanentLockEnabled?: boolean; markClaimedToday?: boolean }): void;
  (e: "switchAgent", agentId: AgentId): void;
}>();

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
  return formatResetCountdown(item.checkin.nextResetAt, props.nowMs);
}

function isSafeHttpsUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}
</script>

<template>
  <div class="provider-group" :data-testid="`quota-row-${item.id}`">
    <div class="provider-row">
      <div class="col-name">
        <button
          type="button"
          class="expand-btn"
          :aria-expanded="expanded"
          :aria-label="`展开 ${item.label} 详情`"
          @click="emit('toggle', item.id)"
        >
          <ChevronDown v-if="expanded" :size="14" aria-hidden="true" />
          <ChevronRight v-else :size="14" aria-hidden="true" />
        </button>
        <div class="name-stack">
          <div class="name-line">
            <button type="button" class="name-trigger" @click="emit('toggle', item.id)">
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
          :disabled="claiming"
          :data-testid="`claim-btn-${item.id}`"
          @click="emit('claim', item.id)"
        >
          {{ claimingTarget === item.id ? "领取中…" : "领取" }}
        </button>

        <template v-else-if="item.checkin.status === 'manual_only'">
          <button
            type="button"
            class="row-primary-btn"
            :disabled="claiming"
            :data-testid="`claim-btn-${item.id}`"
            @click="emit('claim', item.id)"
          >
            {{ claimingTarget === item.id ? "领取中…" : "交给插件" }}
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
            @click="emit('updatePrefs', item.id, { markClaimedToday: true })"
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
            @click="emit('updatePrefs', item.id, { markClaimedToday: false })"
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

    <div v-if="expanded" class="provider-detail" :data-testid="`quota-detail-${item.id}`">
      <div class="detail-grid">
        <div class="detail-info">
          <p class="detail-note">{{ item.note }}</p>
          <div class="meta-line">
            <span>
              数据来源：{{
                item.connectionSource === "dsh_bridge"
                  ? "读到 jet-hub 快照"
                  : item.connectionSource === "acp_probe"
                    ? "本机已安装该 ACP 命令"
                    : "仅平台目录，没有快照"
              }}
            </span>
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
              @change="emit('updatePrefs', item.id, { includeInAutoClaim: ($event.target as HTMLInputElement).checked })"
            />
            <span>参与顶部「一键领取全部」</span>
          </label>

          <label v-if="item.capabilities.permanentLock" class="pref-toggle">
            <input
              type="checkbox"
              :checked="item.prefs.permanentLockEnabled"
              :data-testid="`lock-permanent-${item.id}`"
              @change="emit('updatePrefs', item.id, { permanentLockEnabled: ($event.target as HTMLInputElement).checked })"
            />
            <span>锁定永久积分（仅消耗 15 天内临期与短期积分）</span>
          </label>

          <div class="detail-actions">
            <button
              type="button"
              class="ghost action-btn"
              :disabled="item.activeAgent || switchingAgent === item.acpAgentId"
              :data-testid="`switch-acp-${item.id}`"
              @click="emit('switchAgent', item.acpAgentId)"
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
</template>

<style scoped>
.provider-group + .provider-group {
  border-top: 1px solid var(--bg-divider);
}

.provider-row {
  display: grid;
  grid-template-columns: minmax(260px, 1.35fr) minmax(220px, 1.15fr) minmax(210px, 1.05fr) minmax(150px, auto);
  align-items: center;
  gap: 14px;
  padding: 10px 14px;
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

.action-btn {
  height: 34px;
  padding: 0 12px;
  border: 1px solid var(--bg-divider);
  border-radius: 7px;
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

.green {
  color: var(--green);
}

.amber {
  color: var(--amber);
}

.muted {
  color: var(--text-muted);
}

@media (max-width: 960px) {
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
