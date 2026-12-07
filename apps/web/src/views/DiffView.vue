<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import type { DiffBranchResponse, DiffSessionResponse, SessionSummary } from "@oh-my-cursor/protocol";
import DiffFileList from "../components/DiffFileList.vue";
import { getBranchDiff, getSessionDiff, listSessions } from "../api";

type DiffTab = "branch" | "session";

const route = useRoute();
const router = useRouter();
const tab = ref<DiffTab>("branch");
const branch = ref<DiffBranchResponse | null>(null);
const session = ref<DiffSessionResponse | null>(null);
const sessions = ref<SessionSummary[]>([]);
const notice = ref("");

const selectedId = computed(() => (typeof route.params.id === "string" ? route.params.id : ""));

async function loadBranch(): Promise<void> {
  try {
    branch.value = await getBranchDiff();
  } catch {
    branch.value = null;
    notice.value = "无法读取分支 diff（请检查仓库路径）";
  }
}

async function loadSession(): Promise<void> {
  notice.value = "";
  if (!selectedId.value) {
    session.value = null;
    return;
  }
  try {
    session.value = await getSessionDiff(selectedId.value);
  } catch {
    session.value = null;
    notice.value = "找不到该会话的 diff";
  }
}

async function loadSessions(): Promise<void> {
  try {
    sessions.value = await listSessions();
  } catch {
    sessions.value = [];
  }
}

async function refresh(): Promise<void> {
  await Promise.all([loadBranch(), loadSessions()]);
  await loadSession();
}

function chooseSession(id: string): void {
  void router.push(`/diff/${id}`);
}

onMounted(() => {
  if (selectedId.value) tab.value = "session";
  void refresh();
});

watch(selectedId, () => void loadSession());
</script>

<template>
  <section class="diff-page">
    <div class="toolbar">
      <div class="tabs" role="tablist" aria-label="diff 类型">
        <button type="button" class="tab" :class="{ active: tab === 'branch' }" role="tab" @click="tab = 'branch'">
          分支 diff
        </button>
        <button type="button" class="tab" :class="{ active: tab === 'session' }" role="tab" @click="tab = 'session'">
          会话 diff
        </button>
      </div>
      <button type="button" class="ghost" @click="refresh()">刷新</button>
    </div>

    <div v-if="tab === 'branch'" class="pane">
      <p v-if="branch" class="hint">{{ branch.baseLabel }}</p>
      <DiffFileList :files="branch?.files ?? []" />
    </div>

    <div v-else class="pane">
      <div class="session-row">
        <label class="session-pick">
          <span>会话</span>
          <select :value="selectedId" @change="chooseSession(($event.target as HTMLSelectElement).value)">
            <option value="">选择会话…</option>
            <option v-for="item in sessions" :key="item.id" :value="item.id">{{ item.title || item.id }}</option>
          </select>
        </label>
        <p v-if="session" class="hint">{{ session.title }}</p>
      </div>
      <p v-if="notice" class="notice">{{ notice }}</p>
      <p v-else-if="!selectedId" class="hint">从对话页点「diff」可带上当前会话；或在此选择会话。</p>
      <DiffFileList :files="session?.files ?? []" />
    </div>
  </section>
</template>

<style scoped>
.diff-page {
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: 16px 20px 24px;
  overflow: auto;
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
  flex-wrap: wrap;
}

.tabs {
  display: flex;
  gap: 4px;
  padding: 4px;
  border-radius: 10px;
  border: 1px solid var(--bg-divider);
  background: var(--bg-elevated);
}

.tab {
  border: none;
  padding: 6px 14px;
  border-radius: 8px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.tab.active {
  background: rgba(94, 196, 255, 0.15);
  color: var(--text);
}

.pane {
  flex: 1;
  min-height: 0;
}

.hint {
  margin: 0 0 12px;
  color: var(--text-muted);
  font-size: 13px;
}

.notice {
  margin: 0 0 12px;
  color: #ff7b72;
  font-size: 13px;
}

.session-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 20px;
  margin-bottom: 12px;
}

.session-pick {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-secondary);
}

.session-pick select {
  min-width: 220px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--bg-divider);
  background: var(--bg-elevated);
  color: var(--text);
}
</style>