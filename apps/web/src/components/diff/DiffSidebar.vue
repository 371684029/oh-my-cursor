<script setup lang="ts">
import { Minus, Plus, RotateCcw } from "lucide-vue-next";
import type { FileDiff } from "@oh-my-cursor/protocol";

defineProps<{
  stagedFiles: FileDiff[];
  unstagedFiles: FileDiff[];
  allWorkingFiles: FileDiff[];
  activeFileKey: string;
  commitMessage: string;
  committing: boolean;
  hasStaged: boolean;
  busyPath: string;
}>();

const emit = defineEmits<{
  (e: "update:activeFileKey", key: string): void;
  (e: "update:commitMessage", value: string): void;
  (e: "submitCommit"): void;
  (e: "stage", file: FileDiff): void;
  (e: "unstage", file: FileDiff): void;
  (e: "discard", file: FileDiff): void;
}>();

function fileKey(file: FileDiff): string {
  return `${file.section ?? "all"}::${file.path}`;
}

function opShort(op: FileDiff["op"]): string {
  if (op === "create") return "A";
  if (op === "delete") return "D";
  return "M";
}
</script>

<template>
  <aside class="file-rail" aria-label="变更文件列表">
    <form class="commit-box" @submit.prevent="emit('submitCommit')">
      <input
        :value="commitMessage"
        type="text"
        class="commit-input"
        placeholder="输入提交说明（提交暂存区）"
        aria-label="提交说明"
        :disabled="committing || !hasStaged"
        @input="emit('update:commitMessage', ($event.target as HTMLInputElement).value)"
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
        @click="emit('update:activeFileKey', '__all__')"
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
          <button type="button" class="rail-item" @click="emit('update:activeFileKey', fileKey(file))">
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
            @click="emit('unstage', file)"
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
          <button type="button" class="rail-item" @click="emit('update:activeFileKey', fileKey(file))">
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
            @click="emit('stage', file)"
          >
            <Plus :size="13" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="rail-act danger"
            title="撤销改动"
            :aria-label="`撤销 ${file.path}`"
            :disabled="busyPath === file.path"
            @click="emit('discard', file)"
          >
            <RotateCcw :size="12" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  </aside>
</template>

<style scoped>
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
</style>
