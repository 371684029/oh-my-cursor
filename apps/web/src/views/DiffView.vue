<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  formatDiffReference,
  type DiffBranchResponse,
  type DiffSessionResponse,
  type FileDiff,
  type SessionSummary,
} from "@oh-my-cursor/protocol";
import DiffFileList from "../components/DiffFileList.vue";
import { ApiError, commitDiff, discardDiff, getBranchDiff, getSessionDiff, listSessions, stageDiff, unstageDiff } from "../api";
import { savePendingDraft } from "../draftBridge";

type DiffTab = "branch" | "session";

const route = useRoute();
const router = useRouter();
const tab = ref<DiffTab>("branch");
const branch = ref<DiffBranchResponse | null>(null);
const session = ref<DiffSessionResponse | null>(null);
const sessions = ref<SessionSummary[]>([]);
const notice = ref("");
const feedback = ref("");
const busyPath = ref("");
const committing = ref(false);
const commitMessage = ref("");
const discardTarget = ref<FileDiff | null>(null);

const selectedId = computed(() => (typeof route.params.id === "string" ? route.params.id : ""));
const stagedFiles = computed(() => branch.value?.staged ?? []);
const unstagedFiles = computed(() => branch.value?.unstaged ?? []);
const hasWorkingTreeDiff = computed(() => stagedFiles.value.length > 0 || unstagedFiles.value.length > 0);
const hasStaged = computed(() => stagedFiles.value.length > 0);

async function loadBranch(): Promise<void> {
  try {
    branch.value = await getBranchDiff();
  } catch {
    branch.value = null;
    notice.value = "无法读取分支 diff（请检查仓库路径）";
  }
}

async function loadSession(): Promise<void> {
  if (tab.value === "session") notice.value = "";
  if (!selectedId.value) {
    session.value = null;
    return;
  }
  try {
    session.value = await getSessionDiff(selectedId.value);
  } catch {
    session.value = null;
    if (tab.value === "session") notice.value = "找不到该会话的 diff";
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
  notice.value = "";
  await Promise.all([loadBranch(), loadSessions()]);
  await loadSession();
}

function chooseSession(id: string): void {
  void router.push(`/diff/${id}`);
}

async function stageOne(file: FileDiff): Promise<void> {
  notice.value = "";
  feedback.value = "";
  busyPath.value = file.path;
  try {
    const res = await stageDiff({ paths: [file.path] });
    branch.value = res.diff;
    feedback.value = `已暂存 ${file.path}`;
  } catch (caught) {
    notice.value = caught instanceof ApiError ? caught.message : "暂存失败";
  } finally {
    busyPath.value = "";
  }
}

async function unstageOne(file: FileDiff): Promise<void> {
  notice.value = "";
  feedback.value = "";
  busyPath.value = file.path;
  try {
    const res = await unstageDiff({ paths: [file.path] });
    branch.value = res.diff;
    feedback.value = `已取消暂存 ${file.path}`;
  } catch (caught) {
    notice.value = caught instanceof ApiError ? caught.message : "取消暂存失败";
  } finally {
    busyPath.value = "";
  }
}

async function stageAll(): Promise<void> {
  notice.value = "";
  feedback.value = "";
  busyPath.value = "*";
  try {
    const res = await stageDiff({ all: true });
    branch.value = res.diff;
    feedback.value = "已暂存全部改动";
  } catch (caught) {
    notice.value = caught instanceof ApiError ? caught.message : "全部暂存失败";
  } finally {
    busyPath.value = "";
  }
}

async function unstageAll(): Promise<void> {
  notice.value = "";
  feedback.value = "";
  busyPath.value = "*";
  try {
    const res = await unstageDiff({ all: true });
    branch.value = res.diff;
    feedback.value = "已取消全部暂存";
  } catch (caught) {
    notice.value = caught instanceof ApiError ? caught.message : "取消全部暂存失败";
  } finally {
    busyPath.value = "";
  }
}

function requestDiscard(file: FileDiff): void {
  discardTarget.value = file;
}

async function confirmDiscard(): Promise<void> {
  const file = discardTarget.value;
  if (!file) return;
  discardTarget.value = null;
  notice.value = "";
  feedback.value = "";
  busyPath.value = file.path;
  try {
    const res = await discardDiff({ path: file.path, untracked: Boolean(file.untracked), confirm: true });
    branch.value = res.diff;
    feedback.value = file.untracked ? `已删除未跟踪文件 ${file.path}` : `已撤销 ${file.path} 的未提交改动`;
  } catch (caught) {
    notice.value = caught instanceof ApiError ? caught.message : "撤销改动失败";
  } finally {
    busyPath.value = "";
  }
}

async function submitCommit(): Promise<void> {
  const message = commitMessage.value.trim();
  if (!message || !hasStaged.value || committing.value) return;
  notice.value = "";
  feedback.value = "";
  committing.value = true;
  try {
    const res = await commitDiff(message);
    branch.value = res.diff;
    commitMessage.value = "";
    feedback.value = `已提交 ${res.hash}：${res.summary}`;
  } catch (caught) {
    notice.value = caught instanceof ApiError ? caught.message : "提交失败";
  } finally {
    committing.value = false;
  }
}

function quoteToChat(payload: { file: FileDiff; selectedIndices: number[] }): void {
  const snippet = formatDiffReference(payload.file, payload.selectedIndices);
  savePendingDraft(snippet);
  void router.push("/");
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
      <button v-if="tab === 'branch' && unstagedFiles.length > 0" type="button" class="ghost" :disabled="busyPath !== ''" @click="stageAll()">
        全部暂存
      </button>
      <button v-if="tab === 'branch' && stagedFiles.length > 0" type="button" class="ghost" :disabled="busyPath !== ''" @click="unstageAll()">
        全部取消暂存
      </button>
      <button type="button" class="ghost" @click="refresh()">刷新</button>
    </div>

    <p v-if="notice" class="notice" role="alert">{{ notice }}</p>
    <p v-if="feedback" class="feedback" role="status">{{ feedback }}</p>

    <div v-if="tab === 'branch'" class="pane">
      <p v-if="branch" class="hint">
        {{ branch.baseLabel }} · 点击 diff 行可选中片段后「引用到对话」返工
      </p>

      <form v-if="hasWorkingTreeDiff" class="commit-bar" @submit.prevent="submitCommit">
        <input
          v-model="commitMessage"
          type="text"
          class="commit-input"
          placeholder="输入提交说明（提交当前已暂存改动）"
          aria-label="提交说明"
          :disabled="committing || !hasStaged"
        />
        <button type="submit" class="send" :disabled="committing || !hasStaged || commitMessage.trim().length === 0">
          {{ committing ? "提交中…" : "提交暂存改动" }}
        </button>
      </form>

      <template v-if="hasWorkingTreeDiff">
        <section v-if="stagedFiles.length > 0" class="group" aria-label="已暂存改动">
          <h3 class="group-title">已暂存（{{ stagedFiles.length }}）</h3>
          <DiffFileList
            :files="stagedFiles"
            :show-empty="false"
            actionable
            :busy-path="busyPath"
            @unstage="unstageOne"
            @quote="quoteToChat"
          />
        </section>

        <section v-if="unstagedFiles.length > 0" class="group" aria-label="未暂存改动">
          <h3 class="group-title">未暂存（{{ unstagedFiles.length }}）</h3>
          <DiffFileList
            :files="unstagedFiles"
            :show-empty="false"
            actionable
            :busy-path="busyPath"
            @stage="stageOne"
            @discard="requestDiscard"
            @quote="quoteToChat"
          />
        </section>
      </template>

      <DiffFileList v-else :files="branch?.files ?? []" actionable @quote="quoteToChat" />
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
      <p v-if="!selectedId" class="hint">从对话页点「Diff」可带上当前会话；或在此选择会话。</p>
      <DiffFileList :files="session?.files ?? []" actionable @quote="quoteToChat" />
    </div>

    <div v-if="discardTarget" class="backdrop" @click.self="discardTarget = null">
      <div class="dialog" role="dialog" aria-modal="true" aria-label="确认撤销改动">
        <h3>确认撤销改动</h3>
        <p v-if="discardTarget.untracked" class="dialog-body">
          将永久删除未跟踪文件 <code>{{ discardTarget.path }}</code>，此操作无法恢复。
        </p>
        <p v-else class="dialog-body">
          将丢弃 <code>{{ discardTarget.path }}</code> 的未暂存修改并恢复到暂存区 / HEAD 版本，此操作无法恢复。
        </p>
        <div class="dialog-actions">
          <button type="button" class="ghost" @click="discardTarget = null">取消</button>
          <button type="button" class="danger-btn" @click="confirmDiscard">确认撤销</button>
        </div>
      </div>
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
  gap: 10px;
  margin-bottom: 14px;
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

.feedback {
  margin: 0 0 12px;
  color: #7ee787;
  font-size: 13px;
}

.commit-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 16px;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid var(--bg-divider);
  background: var(--bg-elevated);
}

.commit-input {
  flex: 1;
  min-width: 220px;
  height: 36px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid var(--bg-divider);
  background: var(--bg-main);
  color: var(--text);
  font-size: 13.5px;
}

.group {
  margin-bottom: 18px;
}

.group-title {
  margin: 0 0 8px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-secondary);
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

.backdrop {
  position: fixed;
  inset: 0;
  z-index: 40;
  background: rgba(0, 0, 0, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.dialog {
  width: min(460px, 100%);
  background: #0d1524;
  border: 1px solid var(--bg-divider);
  border-radius: 14px;
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.dialog h3 {
  margin: 0;
  font-size: 15px;
}

.dialog-body {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.dialog-body code {
  color: var(--text);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.danger-btn {
  border: 1px solid rgba(248, 81, 73, 0.5);
  background: rgba(248, 81, 73, 0.2);
  color: #ff7b72;
  border-radius: 8px;
  padding: 7px 14px;
  cursor: pointer;
}
</style>