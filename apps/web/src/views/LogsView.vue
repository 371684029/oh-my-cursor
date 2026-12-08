<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import type { LogEntry, LogKind, LogSummary } from "@oh-my-cursor/protocol";
import { getLog, getSession, listLogs } from "../api";
import { downloadSessionJson, transcriptFromBlocks } from "../transcript";

const route = useRoute();
const router = useRouter();
const runs = ref<LogSummary[]>([]);
const entries = ref<LogEntry[]>([]);
const kind = ref<LogKind | "">("");
const pane = ref<HTMLElement | null>(null);
const autoFollow = ref(true);
let lastScrolledId = "";
let lastEntryCount = 0;
const filters: Array<{ id: LogKind | ""; label: string }> = [
  { id: "", label: "全部" },
  { id: "system", label: "系统" },
  { id: "assistant", label: "助手" },
  { id: "tool", label: "工具" },
  { id: "result", label: "结果" },
  { id: "error", label: "错误" },
];
const kindLabel: Record<LogKind, string> = {
  system: "系统",
  assistant: "助手",
  tool: "工具",
  result: "结果",
  error: "错误",
};

const selectedId = computed(() => (typeof route.params.id === "string" ? route.params.id : ""));

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const time = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
  if (date.toDateString() === new Date().toDateString()) return `今天 ${time}`;
  return `${new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" }).format(date)} ${time}`;
}

function onEntriesScroll(): void {
  const el = pane.value;
  if (!el) return;
  autoFollow.value = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
}

async function scroll(): Promise<void> {
  await nextTick();
  if (pane.value) pane.value.scrollTop = pane.value.scrollHeight;
}

async function load(options: { forceDetail?: boolean } = {}): Promise<void> {
  try {
    runs.value = await listLogs();
  } catch {
    runs.value = [];
  }
  if (!selectedId.value && runs.value[0]) {
    await router.replace(`/logs/${runs.value[0].id}`);
    return;
  }
  if (!selectedId.value) {
    entries.value = [];
    lastScrolledId = "";
    lastEntryCount = 0;
    return;
  }
  const currentRun = runs.value.find((run) => run.id === selectedId.value);
  const switched = lastScrolledId !== `${selectedId.value}:${kind.value}`;
  if (!options.forceDetail && !switched && currentRun && currentRun.status !== "进行中") {
    return;
  }
  try {
    const log = await getLog(selectedId.value, kind.value || undefined);
    const grew = log.entries.length > lastEntryCount;
    entries.value = log.entries;
    if (switched) {
      autoFollow.value = true;
      lastScrolledId = `${selectedId.value}:${kind.value}`;
      lastEntryCount = log.entries.length;
      await scroll();
    } else if (grew) {
      lastEntryCount = log.entries.length;
      if (autoFollow.value) await scroll();
    }
  } catch {
    entries.value = [];
    lastEntryCount = 0;
  }
}

function choose(id: string): void {
  void router.push(`/logs/${id}`);
}

const sessionNotice = ref("");

async function copyTranscript(): Promise<void> {
  sessionNotice.value = "";
  if (!selectedId.value) return;
  try {
    const session = await getSession(selectedId.value);
    await navigator.clipboard.writeText(transcriptFromBlocks(session.blocks));
    sessionNotice.value = "已复制对话文本";
  } catch {
    sessionNotice.value = "复制失败";
  }
}

async function exportJson(): Promise<void> {
  sessionNotice.value = "";
  if (!selectedId.value) return;
  try {
    const session = await getSession(selectedId.value);
    downloadSessionJson(session);
    sessionNotice.value = "已导出 JSON";
  } catch {
    sessionNotice.value = "导出失败";
  }
}

let timer = 0;
onMounted(() => {
  void load({ forceDetail: true });
  timer = window.setInterval(() => void load(), 2000);
});
onUnmounted(() => window.clearInterval(timer));
watch([selectedId, kind], () => void load({ forceDetail: true }));
</script>

<template>
  <section class="logs">
    <aside class="runs">
      <p v-if="runs.length === 0" class="empty">暂无日志</p>
      <button
        v-for="run in runs"
        :key="run.id"
        type="button"
        class="run"
        :class="{ active: run.id === selectedId }"
        @click="choose(run.id)"
      >
        <span class="run-meta">
          <span>{{ formatTime(run.time) }}</span>
          <span class="run-status">{{ run.status }}</span>
        </span>
        <span class="run-id" :title="run.id">{{ run.id }}</span>
      </button>
    </aside>
    <div class="records">
      <div class="filters">
        <div class="filter-tabs">
          <button
            v-for="filter in filters"
            :key="filter.label"
            type="button"
            class="ghost"
            :class="{ active: kind === filter.id }"
            @click="kind = filter.id"
          >
            {{ filter.label }}
          </button>
        </div>
        <div class="session-actions">
          <button type="button" class="ghost" :disabled="!selectedId" @click="copyTranscript()">复制对话</button>
          <button type="button" class="ghost" :disabled="!selectedId" @click="exportJson()">导出 JSON</button>
          <span v-if="sessionNotice" class="notice">{{ sessionNotice }}</span>
        </div>
      </div>
      <div ref="pane" class="entries" @scroll="onEntriesScroll">
        <p v-if="entries.length === 0" class="empty">暂无日志</p>
        <article v-for="(entry, index) in entries" :key="`${entry.time}-${index}`" class="entry">
          <div class="entry-line">
            <span class="entry-time">{{ formatTime(entry.time) }}</span>
            <span class="entry-kind">{{ kindLabel[entry.kind] }}</span>
            <span class="entry-summary">{{ entry.summary }}</span>
          </div>
          <details>
            <summary>原始内容</summary>
            <pre class="raw">{{ JSON.stringify(entry.raw, null, 2) }}</pre>
          </details>
        </article>
      </div>
    </div>
  </section>
</template>

<style scoped>
.logs {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(300px, 360px) minmax(0, 1fr);
}

.runs,
.entries {
  overflow: auto;
}

.runs {
  border-right: 1px solid var(--bg-divider);
  background: var(--bg-sidebar);
}

.run {
  width: 100%;
  min-height: 44px;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  padding: 10px 16px;
  background: transparent;
  border: 0;
  text-align: left;
  color: inherit;
}

.run-meta {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}

.run-id {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 1.35;
  color: var(--text-muted);
  word-break: break-all;
}

.run:hover {
  background: rgba(255, 255, 255, 0.05);
}

.run.active {
  background: rgba(62, 200, 255, 0.14);
  box-shadow: inset 2px 0 0 var(--accent);
}

.run-status,
.entry-time,
.entry-kind {
  color: var(--text-secondary);
}

.filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--bg-divider);
}

.filter-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.session-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.session-actions .notice {
  color: var(--text-muted);
  font-size: 13px;
}

.filters .ghost.active {
  background: rgba(62, 200, 255, 0.16);
  color: var(--accent-strong);
}

.entries {
  padding: 8px 28px 28px;
}

.entry {
  padding: 14px 0;
  border-bottom: 1px solid var(--bg-divider);
}

.entry-line {
  display: flex;
  gap: 10px;
}

.entry-summary {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}

summary {
  color: var(--text-muted);
  cursor: pointer;
  margin-top: 4px;
}

.empty {
  color: var(--text-muted);
  padding: 16px 10px;
}

@media (max-width: 720px) {
  .logs {
    grid-template-columns: 1fr;
    grid-template-rows: 180px minmax(0, 1fr);
  }

  .runs {
    border-right: 0;
    border-bottom: 1px solid var(--bg-divider);
  }
}
</style>
