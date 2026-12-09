<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import type { PlanDetail, PlanStatus, PlanSummary } from "@oh-my-cursor/protocol";
import { ApiError, executePlan, getPlan, listPlans, patchPlan } from "../api";
import { renderMarkdown } from "../markdown";

const route = useRoute();
const router = useRouter();
const rows = ref<PlanSummary[]>([]);
const detail = ref<PlanDetail | null>(null);
const editing = ref(false);
const titleDraft = ref("");
const bodyDraft = ref("");
const notice = ref("");

const sessionFilter = computed(() => (typeof route.query.sessionId === "string" ? route.query.sessionId : ""));
const selectedId = computed(() => (typeof route.params.id === "string" ? route.params.id : ""));
const statusLabel: Record<PlanStatus, string> = {
  draft: "草稿",
  running: "执行中",
  done: "已完成",
  discarded: "已作废",
};

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
}

async function loadList(): Promise<void> {
  try {
    rows.value = await listPlans(sessionFilter.value || undefined);
  } catch {
    rows.value = [];
  }
}

async function loadDetail(): Promise<void> {
  notice.value = "";
  if (!selectedId.value) {
    detail.value = null;
    return;
  }
  try {
    detail.value = await getPlan(selectedId.value);
    if (!editing.value) {
      titleDraft.value = detail.value.title;
      bodyDraft.value = detail.value.body;
    }
  } catch {
    detail.value = null;
    notice.value = "找不到计划";
  }
}

function choose(id: string): void {
  editing.value = false;
  const query = sessionFilter.value ? { sessionId: sessionFilter.value } : undefined;
  void router.push({ path: `/plans/${id}`, query });
}

async function save(options: { exitEdit?: boolean } = {}): Promise<void> {
  if (!detail.value || detail.value.status !== "draft") return;
  const exitEdit = options.exitEdit ?? false;
  const trimmedTitle = titleDraft.value.trim();
  const changed = trimmedTitle !== detail.value.title || bodyDraft.value !== detail.value.body;
  if (!changed) {
    if (exitEdit) editing.value = false;
    return;
  }
  notice.value = "";
  try {
    detail.value = await patchPlan(detail.value.id, { title: trimmedTitle || detail.value.title, body: bodyDraft.value });
    titleDraft.value = detail.value.title;
    bodyDraft.value = detail.value.body;
    if (exitEdit) editing.value = false;
    await loadList();
    notice.value = "已保存";
  } catch (caught) {
    notice.value = caught instanceof ApiError ? caught.message : "保存失败";
  }
}

async function discard(): Promise<void> {
  if (!detail.value) return;
  notice.value = "";
  try {
    detail.value = await patchPlan(detail.value.id, { status: "discarded" });
    editing.value = false;
    await loadList();
  } catch (caught) {
    notice.value = caught instanceof ApiError ? caught.message : "作废失败";
  }
}

async function run(): Promise<void> {
  if (!detail.value) return;
  notice.value = "";
  try {
    await executePlan(detail.value.id);
    await loadDetail();
    await loadList();
    notice.value = "已开始执行";
  } catch (caught) {
    notice.value = caught instanceof ApiError ? caught.message : "执行失败";
  }
}

async function copyBody(): Promise<void> {
  if (!detail.value) return;
  try {
    await navigator.clipboard.writeText(detail.value.body);
    notice.value = "已复制正文";
  } catch {
    notice.value = "复制失败";
  }
}

let timer = 0;
onMounted(() => {
  void loadList();
  void loadDetail();
  timer = window.setInterval(() => {
    void loadList();
    if (!editing.value) void loadDetail();
  }, 2000);
});
onUnmounted(() => window.clearInterval(timer));
watch([selectedId, sessionFilter], () => {
  editing.value = false;
  void loadList();
  void loadDetail();
});
</script>

<template>
  <section class="plans">
    <aside class="list">
      <p v-if="rows.length === 0" class="empty">暂无计划</p>
      <button
        v-for="row in rows"
        :key="row.id"
        type="button"
        class="row"
        :class="{ active: row.id === selectedId }"
        @click="choose(row.id)"
      >
        <span class="row-top">
          <span class="row-title">{{ row.title }}</span>
          <span class="row-status">{{ statusLabel[row.status] }}</span>
        </span>
        <span class="row-id">{{ row.sessionId }}</span>
        <span class="row-time tabular-nums">{{ formatTime(row.createdAt) }}</span>
      </button>
    </aside>
    <div class="detail">
      <div v-if="detail" class="toolbar">
        <button type="button" class="ghost" :disabled="detail.status !== 'draft'" @click="editing = !editing">
          {{ editing ? "预览" : "编辑" }}
        </button>
        <button type="button" class="ghost" @click="copyBody()">复制正文</button>
        <button type="button" class="ghost" :disabled="detail.status !== 'draft'" @click="discard()">作废</button>
        <button type="button" class="send" :disabled="detail.status !== 'draft'" @click="run()">按此执行</button>
        <span v-if="notice" class="notice">{{ notice }}</span>
      </div>
      <p v-else class="empty">{{ notice || "选择一份计划" }}</p>
      <div v-if="detail && editing" class="editor">
        <label>
          标题
          <input v-model="titleDraft" type="text" maxlength="80" @blur="save({ exitEdit: false })" />
        </label>
        <label>
          正文
          <textarea v-model="bodyDraft" rows="16" @blur="save({ exitEdit: false })" />
        </label>
        <button type="button" class="ghost" @click="save({ exitEdit: true })">保存</button>
      </div>
      <article v-else-if="detail" class="markdown" v-html="renderMarkdown(detail.body)" />
    </div>
  </section>
</template>

<style scoped>
.plans {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(300px, 360px) minmax(0, 1fr);
}
.list,
.detail {
  overflow: auto;
}
.list {
  border-right: 1px solid var(--bg-divider);
  background: var(--bg-sidebar);
}
.row {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 4px;
  padding: 10px 16px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
}
.row:hover {
  background: var(--bg-hover);
}
.row.active {
  background: var(--bg-active);
}
.row-top {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
.row-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.row-status,
.row-time,
.notice,
.empty {
  color: var(--text-muted);
  font-size: 12px;
}
.empty {
  margin: 0;
  padding: 16px;
}
.row-id {
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.35;
  color: var(--text-muted);
  word-break: break-all;
}
.toolbar,
.editor {
  padding: 14px 20px;
}
.markdown {
  max-width: 820px;
  padding: 18px 24px 32px;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  border-bottom: 1px solid var(--bg-divider);
}
.editor {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.editor label {
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--text-secondary);
  font-size: 13px;
}
.editor input,
.editor textarea {
  width: 100%;
  border: 1px solid var(--bg-divider);
  border-radius: 8px;
  background: var(--bg-elevated);
  color: var(--text);
  padding: 8px 10px;
  font: inherit;
}
@media (max-width: 720px) {
  .plans {
    grid-template-columns: 1fr;
    grid-template-rows: 180px minmax(0, 1fr);
  }
  .list {
    border-right: 0;
    border-bottom: 1px solid var(--bg-divider);
  }
}
</style>
