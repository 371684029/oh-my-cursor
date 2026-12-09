<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { Minus, Plus, RotateCcw } from "lucide-vue-next";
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
const activeFileKey = ref<string>("__all__");

const selectedId = computed(() => (typeof route.params.id === "string" ? route.params.id : ""));
const stagedFiles = computed(() => branch.value?.staged ?? []);
const unstagedFiles = computed(() => branch.value?.unstaged ?? []);
const hasWorkingTreeDiff = computed(() => stagedFiles.value.length > 0 || unstagedFiles.value.length > 0);
const hasStaged = computed(() => stagedFiles.value.length > 0);

function fileKey(file: FileDiff): string {
  return `${file.section ?? "all"}::${file.path}`;
}

function opShort(op: FileDiff["op"]): string {
  if (op === "create") return "A";
  if (op === "delete") return "D";
  return "M";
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
      <span v-if="tab === 'branch' && branch" class="base-label">{{ branch.error || branch.baseLabel }}</span>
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
        <aside class="file-rail" aria-label="变更文件列表">
          <form class="commit-box" @submit.prevent="submitCommit">
            <input
              v-model="commitMessage"
              type="text"
              class="commit-input"
              placeholder="输入提交说明（提交暂存区）"
              aria-label="提交说明"
              :disabled="committing || !hasStaged"
            />
            <button type="submit" class="send commit-submit" :disabled="committing || !hasStaged || commitMessage.trim().length === 0">
              {{ committing ? "提交中…" : "提交暂存改动" }}
            </button>
          </form>

          <div class="rail-list">
            <button
              type="button"
              class="rail-item rail-all"
              :class="{ active: activeFileKey === '__all__' }"
              @click="activeFileKey = '__all__'"
            >
              <span class="rail-path">全部变更文件</span>
              <span class="rail-count tabular-nums">{{ allWorkingFiles.length }}</span>
            </button>

            <div v-if="stagedFiles.length > 0" class="rail-group">
              <div class="rail-group-head">已暂存（{{ stagedFiles.length }}）</div>
              <div
                v-for="file in stagedFiles"
                :key="fileKey(file)"
                class="rail-row"
                :class="{ active: activeFileKey === fileKey(file) }"
              >
                <button type="button" class="rail-item" @click="activeFileKey = fileKey(file)">
                  <span class="rail-op" :class="file.op">{{ opShort(file.op) }}</span>
                  <span class="rail-path" :title="file.path">{{ file.path }}</span>
                  <span class="rail-stat tabular-nums">
                    <span v-if="file.added" class="add">+{{ file.added }}</span>
                    <span v-if="file.removed" class="del">-{{ file.removed }}</span>
                  </span>
                </button>
                <button
                  type="button"
                  class="rail-act"
                  title="取消暂存"
                  :aria-label="`取消暂存 ${file.path}`"
                  :disabled="busyPath === file.path"
                  @click="unstageOne(file)"
                >
                  <Minus :size="13" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div v-if="unstagedFiles.length > 0" class="rail-group">
              <div class="rail-group-head">未暂存（{{ unstagedFiles.length }}）</div>
              <div
                v-for="file in unstagedFiles"
                :key="fileKey(file)"
                class="rail-row"
                :class="{ active: activeFileKey === fileKey(file) }"
              >
                <button type="button" class="rail-item" @click="activeFileKey = fileKey(file)">
                  <span class="rail-op" :class="file.op">{{ opShort(file.op) }}</span>
                  <span class="rail-path" :title="file.path">{{ file.path }}</span>
                  <span class="rail-stat tabular-nums">
                    <span v-if="file.added" class="add">+{{ file.added }}</span>
                    <span v-if="file.removed" class="del">-{{ file.removed }}</span>
                  </span>
                </button>
                <button
                  type="button"
                  class="rail-act"
                  title="暂存"
                  :aria-label="`暂存 ${file.path}`"
                  :disabled="busyPath === file.path"
                  @click="stageOne(file)"
                >
                  <Plus :size="13" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  class="rail-act danger"
                  title="撤销改动"
                  :aria-label="`撤销 ${file.path}`"
                  :disabled="busyPath === file.path"
                  @click="requestDiscard(file)"
                >
                  <RotateCcw :size="12" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </aside>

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
        <p v-if="branch?.error" class="hint">{{ branch.error }}</p>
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

.file-rail {
  width: 296px;
  flex: none;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--bg-divider);
  background: var(--bg-sidebar);
  overflow: hidden;
}

.commit-box {
  flex: none;
  padding: 12px;
  border-bottom: 1px solid var(--bg-divider);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.commit-input {
  width: 100%;
  height: 34px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid var(--bg-divider);
  background: var(--bg-main);
  color: var(--text);
  font-size: 13px;
}

.commit-submit {
  width: 100%;
  height: 32px;
  font-size: 12.5px;
}

.rail-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.rail-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.rail-group-head {
  padding: 4px 8px;
  color: var(--text-muted);
  font-size: 11.5px;
  font-weight: 600;
}

.rail-row {
  display: flex;
  align-items: center;
  border-radius: 6px;
  padding-right: 4px;
  transition: background-color 100ms ease;
}

.rail-row:hover {
  background: var(--bg-hover);
}

.rail-row.active {
  background: var(--bg-active);
}

.rail-item {
  flex: 1;
  min-width: 0;
  min-height: 30px;
  padding: 0 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12.5px;
  display: flex;
  align-items: center;
  gap: 7px;
  text-align: left;
}

.rail-row.active .rail-item,
.rail-item.active,
.rail-row:hover .rail-item {
  color: var(--text);
}

.rail-all {
  flex: none;
  border: 1px solid transparent;
}

.rail-all:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.rail-all.active {
  background: var(--bg-active);
  color: var(--text);
}

.rail-op {
  width: 14px;
  flex: none;
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 700;
  color: var(--amber);
}

.rail-op.create {
  color: var(--green);
}

.rail-op.delete {
  color: var(--red);
}

.rail-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: 12px;
}

.rail-count {
  font-size: 11.5px;
  color: var(--text-muted);
}

.rail-stat {
  display: inline-flex;
  gap: 4px;
  font-family: var(--font-mono);
  font-size: 11px;
  flex: none;
}

.rail-stat .add {
  color: var(--green);
}

.rail-stat .del {
  color: var(--red);
}

.rail-act {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.rail-act:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.09);
  color: var(--text);
}

.rail-act.danger:hover:not(:disabled) {
  color: var(--red);
}

.diff-main {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  padding: 14px 18px 24px;
}

.single-scroll {
  flex: 1;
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

.backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
  background: rgba(0, 0, 0, 0.58);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.dialog {
  width: min(460px, 100%);
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider-strong);
  border-radius: 12px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.58);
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
  font-family: var(--font-mono);
}

.dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.danger-btn {
  border: 1px solid rgba(248, 113, 113, 0.45);
  background: rgba(248, 113, 113, 0.16);
  color: var(--red);
  border-radius: 7px;
  padding: 6px 14px;
  font-size: 13px;
  cursor: pointer;
}

.danger-btn:hover {
  background: rgba(248, 113, 113, 0.24);
}
</style>