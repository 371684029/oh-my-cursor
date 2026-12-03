<script setup lang="ts">
import type { LogKind } from "@oh-my-cursor/protocol";
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useRouter } from "vue-router";
import SettingsDialog from "../components/SettingsDialog.vue";
import TopBar from "../components/TopBar.vue";
import { useSessionStore } from "../stores/session";

const store = useSessionStore();
const router = useRouter();
const filter = ref<LogKind | "">("");
const openSeq = ref<number | null>(null);
const scroller = ref<HTMLElement | null>(null);
let timer = 0;

const filters: Array<{ id: LogKind | ""; label: string }> = [
  { id: "", label: "全部" },
  { id: "system", label: "系统" },
  { id: "assistant", label: "助手" },
  { id: "tool", label: "工具" },
  { id: "result", label: "结果" },
  { id: "error", label: "错误" },
];

const visibleLines = computed(() =>
  filter.value ? store.logLines.filter((line) => line.kind === filter.value) : store.logLines,
);

onMounted(() => {
  void (async () => {
    await store.loadLogs();
    if (!store.selectedLogId && store.logs[0]) await store.openLog(store.logs[0].id);
    else if (store.selectedLogId) await store.refreshOpenLog();
  })();
  timer = window.setInterval(() => {
    void store.loadLogs().then(() => store.refreshOpenLog());
  }, 700);
});

onUnmounted(() => window.clearInterval(timer));

watch(
  () => store.logLines.length,
  async () => {
    await nextTick();
    const node = scroller.value;
    if (node) node.scrollTop = node.scrollHeight;
  },
);

function formatTime(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  const clock = date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
  if (sameDay) return `今天 ${clock}`;
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${month}-${day} ${clock}`;
}

function kindLabel(kind: LogKind) {
  return filters.find((item) => item.id === kind)?.label ?? kind;
}
</script>

<template>
  <div class="shell">
    <TopBar
      mode="logs"
      title="日志"
      :connection="store.connectionLabel"
      @back="router.push('/')"
      @open-settings="store.settingsOpen = true"
    />
    <div class="logs">
      <aside class="log-list">
        <p v-if="store.logs.length === 0" class="empty" data-testid="logs-empty">暂无日志</p>
        <button
          v-for="run in store.logs"
          :key="run.id"
          class="log-row"
          :class="{ active: run.id === store.selectedLogId }"
          type="button"
          data-testid="log-run"
          @click="store.openLog(run.id)"
        >
          <small>{{ formatTime(run.time) }} {{ run.status }}</small>
          <span>{{ run.title }}</span>
        </button>
      </aside>
      <section class="log-main">
        <div class="filters">
          <button
            v-for="item in filters"
            :key="item.label"
            class="chip"
            :class="{ active: filter === item.id }"
            type="button"
            @click="filter = item.id"
          >
            {{ item.label }}
          </button>
        </div>
        <div ref="scroller" class="log-lines" data-testid="log-lines">
          <p v-if="store.logs.length === 0" class="empty">暂无日志</p>
          <article v-for="line in visibleLines" :key="line.seq" class="log-line" data-testid="log-line">
            <button type="button" @click="openSeq = openSeq === line.seq ? null : line.seq">
              <span class="log-meta">{{ formatTime(line.time) }}</span>
              <strong>{{ kindLabel(line.kind) }}</strong>
              <span>{{ line.summary }}</span>
            </button>
            <pre v-if="openSeq === line.seq" class="raw-json">{{ JSON.stringify(line.raw, null, 2) }}</pre>
          </article>
        </div>
      </section>
    </div>
    <SettingsDialog
      :open="store.settingsOpen"
      :workspace-root="store.workspaceRoot"
      :model="store.model"
      :error="store.settingsError"
      @close="store.settingsOpen = false"
      @save="(workspace, model) => store.saveConfig(workspace, model)"
    />
  </div>
</template>
