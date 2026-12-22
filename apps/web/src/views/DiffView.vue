<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { FolderOpen, FolderX, GitBranch } from "lucide-vue-next";
import {
  formatDiffReference,
  type DiffBranchResponse,
  type DiffSessionResponse,
  type FileDiff,
  type SessionSummary,
} from "@oh-my-cursor/protocol";
import DiffDiscardDialog from "../components/diff/DiffDiscardDialog.vue";
import DiffSidebar from "../components/diff/DiffSidebar.vue";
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
const activeFileKey = ref<string>("__all__");

const selectedId = computed(() => (typeof route.params.id === "string" ? route.params.id : ""));
const stagedFiles = computed(() => branch.value?.staged ?? []);
const unstagedFiles = computed(() => branch.value?.unstaged ?? []);
const hasWorkingTreeDiff = computed(() => stagedFiles.value.length > 0 || unstagedFiles.value.length > 0);
const hasStaged = computed(() => stagedFiles.value.length > 0);

function fileKey(file: FileDiff): string {
  return `${file.section ?? "all"}::${file.path}`;
}

const allWorkingFiles = computed(() => [...stagedFiles.value, ...unstagedFiles.value]);

const selectedBranchFile = computed<FileDiff | null>(() => {
  if (activeFileKey.value === "__all__") return null;
  return allWorkingFiles.value.find((item) => fileKey(item) === activeFileKey.value) ?? null;
});

watch(
  allWorkingFiles,
  (files) => {
    if (files.length === 0) {
      activeFileKey.value = "__all__";
      return;
    }
    if (activeFileKey.value === "__all__") return;
    const stillExists = files.some((item) => fileKey(item) === activeFileKey.value);
    if (!stillExists) {
      const prevPath = activeFileKey.value.split("::")[1];
      const moved = prevPath ? files.find((item) => item.path === prevPath) : undefined;
      activeFileKey.value = moved ? fileKey(moved) : fileKey(files[0]!);
    }
  },
  { immediate: true },
);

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
      <span v-if="tab === 'branch' && branch" class="base-label">{{
        branch.status && branch.status !== "error" ? branch.baseLabel : branch.error || branch.baseLabel
      }}</span>
      <div class="toolbar-right">
        <button v-if="tab === 'branch' && unstagedFiles.length > 0" type="button" class="ghost" :disabled="busyPath !== ''" @click="stageAll()">
          全部暂存
        </button>
        <button v-if="tab === 'branch' && stagedFiles.length > 0" type="button" class="ghost" :disabled="busyPath !== ''" @click="unstageAll()">
          全部取消暂存
        </button>
        <button type="button" class="ghost" @click="refresh()">刷新</button>
      </div>
    </div>

    <p v-if="notice" class="notice" role="alert">{{ notice }}</p>
    <p v-if="feedback" class="feedback" role="status">{{ feedback }}</p>

    <div v-if="tab === 'branch'" class="pane">
      <div v-if="hasWorkingTreeDiff" class="split-layout" data-testid="diff-split">
        <DiffSidebar
          v-model:active-file-key="activeFileKey"
          v-model:commit-message="commitMessage"
          :staged-files="stagedFiles"
          :unstaged-files="unstagedFiles"
          :all-working-files="allWorkingFiles"
          :committing="committing"
          :has-staged="hasStaged"
          :busy-path="busyPath"
          @submit-commit="submitCommit"
          @stage="stageOne"
          @unstage="unstageOne"
          @discard="requestDiscard"
        />

        <div class="diff-main">
          <p class="hint">点击代码行可选中片段（支持 Shift 连选），然后点击「引用到对话」返工</p>

          <template v-if="selectedBranchFile">
            <DiffFileList
              :files="[selectedBranchFile]"
              :show-empty="false"
              actionable
              :busy-path="busyPath"
              @stage="stageOne"
              @unstage="unstageOne"
              @discard="requestDiscard"
              @quote="quoteToChat"
            />
          </template>
          <template v-else>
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
        </div>
      </div>

      <div v-else class="single-scroll">
        <div v-if="branch?.status === 'unconfigured'" class="state-card" data-testid="diff-state-unconfigured">
          <FolderOpen class="state-icon" :size="24" aria-hidden="true" />
          <h2 class="state-title">尚未选择工作区</h2>
          <p class="state-desc">Diff 会自动跟随所选目录检测 Git 状态。请先在设置中配置一个本地文件夹路径。</p>
          <div class="state-actions">
            <RouterLink to="/settings" class="send">前往设置</RouterLink>
          </div>
        </div>
        <div v-else-if="branch?.status === 'invalid'" class="state-card" data-testid="diff-state-invalid">
          <FolderX class="state-icon warn" :size="24" aria-hidden="true" />
          <h2 class="state-title">仓库路径无法访问</h2>
          <p class="state-desc">{{ branch.error }}</p>
          <div class="state-actions">
            <RouterLink to="/settings" class="send">修改仓库路径</RouterLink>
          </div>
        </div>
        <div v-else-if="branch?.status === 'not_git'" class="state-card" data-testid="diff-state-not-git">
          <GitBranch class="state-icon" :size="24" aria-hidden="true" />
          <h2 class="state-title">当前目录不是 Git 仓库</h2>
          <p class="state-desc">已读取当前工作区目录，但未检测到 Git 仓库。你可以在终端中初始化，或在设置中切换到其他仓库。</p>
          <div class="state-actions">
            <RouterLink to="/terminal" class="ghost">打开终端</RouterLink>
            <RouterLink to="/settings" class="ghost">切换仓库</RouterLink>
          </div>
        </div>
        <p v-else-if="branch?.error" class="hint">{{ branch.error }}</p>
        <DiffFileList v-else :files="branch?.files ?? []" actionable @quote="quoteToChat" />
      </div>
    </div>

    <div v-else class="pane single-scroll">
      <div class="session-row">
        <label class="session-pick">
          <span>会话</span>
          <select :value="selectedId" @change="chooseSession(($event.target as HTMLSelectElement).value)">
            <option value="">选择会话…</option>
            <option v-for="item in sessions" :key="item.id" :value="item.id">{{ item.title || item.id }}</option>
          </select>
        </label>
        <p v-if="session" class="hint session-title-hint">{{ session.title }}</p>
      </div>
      <p v-if="!selectedId" class="hint">从对话页点「Diff」可带上当前会话；或在此选择会话。</p>
      <DiffFileList :files="session?.files ?? []" actionable @quote="quoteToChat" />
    </div>

    <DiffDiscardDialog :target="discardTarget" @cancel="discardTarget = null" @confirm="confirmDiscard" />
  </section>
</template>

<style scoped>
.diff-page {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.toolbar {
  flex: none;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 16px;
  border-bottom: 1px solid var(--bg-divider);
  background: var(--bg-main);
  flex-wrap: wrap;
}

.tabs {
  display: flex;
  gap: 3px;
  padding: 3px;
  border-radius: 8px;
  border: 1px solid var(--bg-divider);
  background: var(--bg-elevated);
}

.tab {
  border: none;
  padding: 4px 12px;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12.5px;
  cursor: pointer;
}

.tab.active {
  background: var(--bg-active);
  color: var(--text);
}

.base-label {
  color: var(--text-muted);
  font-size: 12.5px;
}

.toolbar-right {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 6px;
}

.pane {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.split-layout {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

.diff-main,
.single-scroll {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 14px 18px 24px;
}

.hint {
  margin: 0 0 12px;
  color: var(--text-muted);
  font-size: 12.5px;
}

.session-title-hint {
  margin: 0;
}

.notice {
  margin: 0;
  padding: 8px 16px;
  color: var(--red);
  font-size: 12.5px;
  background: rgba(248, 113, 113, 0.08);
  border-bottom: 1px solid rgba(248, 113, 113, 0.2);
}

.feedback {
  margin: 0;
  padding: 8px 16px;
  color: var(--green);
  font-size: 12.5px;
  background: rgba(74, 222, 128, 0.08);
  border-bottom: 1px solid rgba(74, 222, 128, 0.2);
}

.group {
  margin-bottom: 18px;
}

.group-title {
  margin: 0 0 8px;
  font-size: 12.5px;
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
  min-width: 240px;
  padding: 6px 10px;
  border-radius: 7px;
  border: 1px solid var(--bg-divider);
  background: var(--bg-elevated);
  color: var(--text);
}

.state-card {
  max-width: 460px;
  margin: 56px auto 0;
  padding: 28px 24px;
  border-radius: 12px;
  border: 1px solid var(--bg-divider);
  background: var(--bg-elevated);
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 10px;
}

.state-icon {
  color: var(--text-secondary);
}

.state-icon.warn {
  color: var(--amber);
}

.state-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--text);
}

.state-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary);
  word-break: break-word;
}

.state-actions {
  margin-top: 6px;
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>