<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import type { ArtifactKind, ArtifactWithShare, RunDetailResponse } from "@oh-my-cursor/protocol";
import { ApiError, approveRunApi, cancelRunApi, getRun, issueArtifactShare, revokeArtifactShare } from "../api";
import { buildNavMenuItems, copyLink, showContextMenu } from "../composables/useContextMenu";
import { renderMarkdown } from "../markdown";

const route = useRoute();
const router = useRouter();
const run = ref<RunDetailResponse | null>(null);
const loading = ref(true);
const error = ref("");
const actionNotice = ref("");
const busyAction = ref(false);

const KIND_LABELS: Record<ArtifactKind, string> = {
  summary: "结论",
  diff: "Diff",
  plan: "计划",
  log: "日志",
};

const STATE_LABELS: Record<RunDetailResponse["state"], string> = {
  submitted: "已提交",
  working: "执行中",
  input_required: "待审批",
  completed: "已完成",
  failed: "失败",
  canceled: "已取消",
};

const runId = computed(() => (typeof route.params.runId === "string" ? route.params.runId : ""));

const renderedSummary = computed(() => renderMarkdown(run.value?.summary?.text || ""));

async function load(): Promise<void> {
  if (!runId.value) return;
  loading.value = true;
  error.value = "";
  try {
    run.value = await getRun(runId.value);
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : "无法加载任务";
    run.value = null;
  } finally {
    loading.value = false;
  }
}

async function handleShare(art: ArtifactWithShare): Promise<void> {
  actionNotice.value = "";
  try {
    const share = await issueArtifactShare(art.id);
    await copyLink(share.url);
    actionNotice.value = `已生成并复制「${KIND_LABELS[art.kind]}」分享链接`;
    await load();
  } catch (caught) {
    actionNotice.value = caught instanceof ApiError ? caught.message : "生成分享链接失败";
  }
}

async function handleRevoke(art: ArtifactWithShare): Promise<void> {
  actionNotice.value = "";
  try {
    await revokeArtifactShare(art.id);
    actionNotice.value = `已撤销「${KIND_LABELS[art.kind]}」分享链接`;
    await load();
  } catch (caught) {
    actionNotice.value = caught instanceof ApiError ? caught.message : "撤销失败";
  }
}

async function handleApprove(): Promise<void> {
  if (!run.value) return;
  busyAction.value = true;
  actionNotice.value = "";
  try {
    const result = await approveRunApi(run.value.id);
    await router.push(`/runs/${result.execution.id}`);
  } catch (caught) {
    actionNotice.value = caught instanceof ApiError ? caught.message : "审批失败";
  } finally {
    busyAction.value = false;
  }
}

async function handleCancel(): Promise<void> {
  if (!run.value) return;
  busyAction.value = true;
  actionNotice.value = "";
  try {
    const result = await cancelRunApi(run.value.id);
    run.value = result.run;
  } catch (caught) {
    actionNotice.value = caught instanceof ApiError ? caught.message : "取消失败";
  } finally {
    busyAction.value = false;
  }
}

function relativeSharePath(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.pathname;
  } catch {
    return url;
  }
}

onMounted(() => void load());
watch(runId, () => void load());
</script>

<template>
  <section class="page" data-testid="run-view">
    <div class="sheet">
      <p v-if="loading" class="muted">加载中…</p>
      <p v-else-if="error" class="err">{{ error }}</p>

      <template v-else-if="run">
        <header class="head">
          <div class="head-top">
            <h1>{{ run.summary?.headline || "任务详情" }}</h1>
            <span class="state">{{ STATE_LABELS[run.state] }}</span>
          </div>
          <p class="meta">
            <span>来源：{{ run.source === "api" ? "上游 API" : "人工操作" }}</span>
            <span v-if="run.canceledBy">取消方：{{ run.canceledBy === "api" ? "上游 API" : "人工" }}</span>
            <span>模式：{{ run.input.mode }}</span>
            <span>改动文件：{{ run.summary?.changedFilesCount ?? 0 }}</span>
            <router-link
              class="inline-link"
              :to="`/sessions/${run.sessionId}`"
              @contextmenu="showContextMenu($event, buildNavMenuItems('会话', `/sessions/${run.sessionId}`))"
            >
              返回会话 →
            </router-link>
          </p>
        </header>

        <div v-if="run.state === 'input_required' || run.state === 'working'" class="action-bar">
          <button
            v-if="run.state === 'input_required'"
            type="button"
            class="primary-btn"
            :disabled="busyAction"
            data-testid="run-approve-btn"
            @click="handleApprove"
          >
            审批并执行计划
          </button>
          <button
            v-if="run.state === 'working'"
            type="button"
            class="ghost"
            :disabled="busyAction"
            @click="handleCancel"
          >
            停止任务
          </button>
        </div>

        <p class="disclaimer">提示：产出快照已自动执行脱敏处理，对外分享前仍请留意业务敏感信息。</p>
        <p v-if="actionNotice" class="ok">{{ actionNotice }}</p>

        <section class="card" v-if="run.artifacts.length">
          <h2>产出物与分享链接</h2>
          <div class="artifact-list">
            <div v-for="art in run.artifacts" :key="art.id" class="artifact-row" data-testid="artifact-row">
              <div class="art-info">
                <strong>{{ KIND_LABELS[art.kind] }}</strong>
                <span class="art-title">{{ art.title }}</span>
                <span v-if="art.truncated" class="truncated-note">已截断</span>
              </div>
              <div class="art-actions">
                <template v-if="art.share">
                  <router-link
                    class="ghost"
                    :to="relativeSharePath(art.share.url)"
                    target="_blank"
                    @contextmenu="showContextMenu($event, buildNavMenuItems(`${KIND_LABELS[art.kind]}快照`, relativeSharePath(art.share.url)))"
                  >
                    打开快照
                  </router-link>
                  <button type="button" class="ghost" @click="copyLink(art.share.url)">复制链接</button>
                  <button type="button" class="ghost danger-text" @click="handleRevoke(art)">撤销</button>
                </template>
                <button v-else type="button" class="ghost" @click="handleShare(art)">生成分享链接</button>
              </div>
            </div>
          </div>
        </section>

        <section class="card">
          <h2>执行结论</h2>
          <article v-if="run.summary?.text" class="markdown" v-html="renderedSummary" />
          <p v-else class="muted">暂无文本结论。</p>
        </section>
      </template>
    </div>
  </section>
</template>

<style scoped>
.page {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.sheet {
  max-width: 820px;
  margin: 0 auto;
  padding: 28px 24px 48px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.head-top {
  display: flex;
  align-items: center;
  gap: 12px;
}

h1 {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
}

h2 {
  margin: 0 0 12px;
  font-size: 14px;
  font-weight: 600;
}

.state {
  flex: none;
  font-size: 12px;
  color: var(--text-secondary);
  border: 1px solid var(--bg-divider-strong);
  border-radius: 6px;
  padding: 2px 8px;
}

.meta {
  margin: 8px 0 0;
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  font-size: 12.5px;
  color: var(--text-muted);
}

.inline-link {
  color: var(--accent);
  text-decoration: none;
}

.inline-link:hover {
  text-decoration: underline;
}

.disclaimer {
  margin: 0;
  font-size: 12.5px;
  color: var(--text-muted);
}

.action-bar {
  display: flex;
  gap: 10px;
}

.primary-btn {
  border: 0;
  border-radius: 8px;
  background: var(--accent);
  color: #0d1117;
  font-weight: 600;
  font-size: 13px;
  padding: 8px 14px;
  cursor: pointer;
}

.card {
  border: 1px solid var(--bg-divider);
  border-radius: 10px;
  background: var(--bg-elevated);
  padding: 16px 18px;
}

.artifact-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.artifact-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--bg-divider);
  flex-wrap: wrap;
}

.artifact-row:first-child {
  padding-top: 0;
  border-top: 0;
}

.art-info {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.art-title {
  color: var(--text-secondary);
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.truncated-note {
  font-size: 11px;
  color: var(--amber);
}

.art-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.danger-text {
  color: var(--red);
}

.ok {
  margin: 0;
  color: #7fc99a;
  font-size: 13px;
}

.err {
  color: var(--red);
}

.muted {
  color: var(--text-muted);
}
</style>
