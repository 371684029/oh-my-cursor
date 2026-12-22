<script setup lang="ts">
import type { QuotasSummary } from "@oh-my-cursor/protocol";

defineProps<{
  summary: QuotasSummary | null;
  acpCount: number;
  activeAgentId: string;
}>();

function formatTime(iso: string | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
</script>

<template>
  <section class="summary-strip" aria-label="额度总览指标" data-testid="quotas-summary">
    <div class="metric">
      <span class="metric-label">今日可领积分</span>
      <strong class="metric-value tabular-nums" :class="{ amber: (summary?.claimableCount ?? 0) > 0 }">
        {{ summary?.claimableCount ?? 0 }}
        <small>家</small>
      </strong>
      <span class="metric-meta tabular-nums">
        可自动 {{ summary?.autoClaimableCount ?? 0 }} · 需直达 {{ summary?.manualClaimableCount ?? 0 }}
      </span>
    </div>

    <div class="metric">
      <span class="metric-label">临期积分预警</span>
      <strong class="metric-value tabular-nums" :class="{ amber: (summary?.imminentWarningCount ?? 0) > 0 }">
        {{ summary?.imminentWarningCount ?? 0 }}
        <small>家</small>
      </strong>
      <span class="metric-meta">5 天内到期优先消耗</span>
    </div>

    <div class="metric">
      <span class="metric-label">本机 ACP 代理</span>
      <strong class="metric-value tabular-nums">
        {{ summary?.readyAcpCount ?? 0 }} / {{ acpCount }}
      </strong>
      <span class="metric-meta">当前对话：{{ activeAgentId }}</span>
    </div>

    <div class="metric">
      <span class="metric-label">Jet Hub 快照</span>
      <strong class="metric-value" :class="{ green: summary?.dshConnected }">
        {{ summary?.dshConnected ? "已读到余额" : "目录里没有快照" }}
      </strong>
      <span class="metric-meta tabular-nums">只读 jet-hub · {{ formatTime(summary?.lastSyncedAt) }}</span>
    </div>
  </section>
</template>

<style scoped>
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

.green {
  color: var(--green);
}

.amber {
  color: var(--amber);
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
}
</style>
