<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import type {
  ArtifactKind,
  DiffArtifactPayload,
  LogArtifactPayload,
  PlanArtifactPayload,
  PublicShareResponse,
  SummaryArtifactPayload,
} from "@oh-my-cursor/protocol";
import { ApiError, getPublicShare } from "../api";
import DiffFileList from "../components/DiffFileList.vue";
import { renderMarkdown } from "../markdown";

const route = useRoute();
const data = ref<PublicShareResponse | null>(null);
const loading = ref(true);
const error = ref("");

const KIND_LABELS: Record<ArtifactKind, string> = {
  log: "运行日志快照",
  diff: "代码 Diff 快照",
  plan: "执行计划快照",
  summary: "任务结论快照",
};

const SOURCE_LABELS: Record<DiffArtifactPayload["source"], string> = {
  session: "仅本次会话改动",
  workspace: "工作区差异",
  both: "本次会话改动 + 工作区差异",
};

const token = computed(() => (typeof route.params.token === "string" ? route.params.token : ""));
const logPayload = computed(() => (data.value?.kind === "log" ? (data.value.payload as LogArtifactPayload) : null));
const diffPayload = computed(() => (data.value?.kind === "diff" ? (data.value.payload as DiffArtifactPayload) : null));
const planPayload = computed(() => (data.value?.kind === "plan" ? (data.value.payload as PlanArtifactPayload) : null));
const summaryPayload = computed(() =>
  data.value?.kind === "summary" ? (data.value.payload as SummaryArtifactPayload) : null,
);

async function load(): Promise<void> {
  if (!token.value) return;
  loading.value = true;
  error.value = "";
  try {
    data.value = await getPublicShare(token.value);
  } catch (caught) {
    data.value = null;
    error.value = caught instanceof ApiError ? caught.message : "分享链接无效或已过期";
  } finally {
    loading.value = false;
  }
}

onMounted(() => void load());
watch(token, () => void load());
</script>

<template>
  <main class="share-page" data-testid="share-view">
    <div class="share-shell">
      <div v-if="loading" class="share-state">加载快照中…</div>

      <div v-else-if="error" class="share-state share-error" data-testid="share-error">
        <h1>无法访问此分享</h1>
        <p>{{ error }}</p>
      </div>

      <template v-else-if="data">
        <header class="share-head">
          <div class="share-kicker">{{ KIND_LABELS[data.kind] }} · 只读快照</div>
          <h1>{{ data.title }}</h1>
          <p class="share-meta">
            <span>生成时间：{{ new Date(data.createdAt).toLocaleString() }}</span>
            <span v-if="data.expiresAt">有效期至：{{ new Date(data.expiresAt).toLocaleString() }}</span>
            <span v-else>永久有效</span>
            <span v-if="data.truncated" class="truncated">内容过大已截断</span>
          </p>
          <p class="share-disclaimer">此页面为只读脱敏快照，仅用于查看与评审，不包含任何操作控制能力。</p>
        </header>

        <section v-if="summaryPayload" class="share-card">
          <h2>{{ summaryPayload.headline }}</h2>
          <p class="share-meta">
            <span>状态：{{ summaryPayload.state }}</span>
            <span>来源：{{ summaryPayload.source === "api" ? "上游 API" : "人工操作" }}</span>
            <span v-if="summaryPayload.canceledBy">取消方：{{ summaryPayload.canceledBy === "api" ? "上游 API" : "人工" }}</span>
            <span>改动文件：{{ summaryPayload.changedFilesCount }}</span>
          </p>
          <article v-if="summaryPayload.text" class="markdown" v-html="renderMarkdown(summaryPayload.text)" />
        </section>

        <section v-else-if="planPayload" class="share-card">
          <h2>{{ planPayload.title }}</h2>
          <article class="markdown" v-html="renderMarkdown(planPayload.body)" />
        </section>

        <section v-else-if="diffPayload" class="share-card">
          <p class="share-meta">
            <span>差异来源：{{ SOURCE_LABELS[diffPayload.source] }}</span>
            <span v-if="diffPayload.workspaceDiffNote">{{ diffPayload.workspaceDiffNote }}</span>
          </p>
          <DiffFileList :files="diffPayload.files" />
          <template v-if="diffPayload.workspaceFiles?.length">
            <h3 class="sub-head">工作区差异</h3>
            <DiffFileList :files="diffPayload.workspaceFiles" />
          </template>
        </section>

        <section v-else-if="logPayload" class="share-card">
          <ul class="log-list">
            <li v-for="(entry, idx) in logPayload.entries" :key="idx" class="log-row">
              <span class="log-time">{{ entry.time }}</span>
              <span class="log-kind">{{ entry.kind }}</span>
              <span class="log-summary">{{ entry.summary }}</span>
            </li>
          </ul>
        </section>
      </template>
    </div>
  </main>
</template>

<style scoped>
.share-page {
  min-height: 100vh;
  background: var(--bg-main);
  color: var(--text);
  padding: 36px 24px 64px;
}

.share-shell {
  max-width: 920px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.share-state {
  padding: 64px 24px;
  text-align: center;
  color: var(--text-muted);
}

.share-error h1 {
  color: var(--text);
  font-size: 20px;
  margin: 0 0 8px;
}

.share-head {
  border-bottom: 1px solid var(--bg-divider);
  padding-bottom: 16px;
}

.share-kicker {
  font-size: 12px;
  color: var(--text-muted);
  margin-bottom: 6px;
}

.share-head h1 {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
}

.share-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  margin: 8px 0 0;
  font-size: 12.5px;
  color: var(--text-muted);
}

.share-disclaimer {
  margin: 10px 0 0;
  font-size: 12.5px;
  color: var(--text-secondary);
}

.truncated {
  color: var(--amber);
}

.share-card {
  border: 1px solid var(--bg-divider);
  border-radius: 10px;
  background: var(--bg-elevated);
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.share-card h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.sub-head {
  margin: 12px 0 0;
  font-size: 13.5px;
  color: var(--text-secondary);
}

.log-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-family: var(--font-mono);
  font-size: 12px;
}

.log-row {
  display: grid;
  grid-template-columns: 190px 72px 1fr;
  gap: 10px;
  padding: 4px 0;
  border-bottom: 1px solid var(--bg-divider);
}

.log-time {
  color: var(--text-muted);
}

.log-kind {
  color: var(--accent);
}

.log-summary {
  color: var(--text);
  word-break: break-word;
}
</style>
