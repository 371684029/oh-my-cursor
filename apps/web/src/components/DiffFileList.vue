<script setup lang="ts">
import { ref } from "vue";
import { DIFF_DISPLAY_LINES, type FileDiff } from "@oh-my-cursor/protocol";

defineProps<{ files: FileDiff[] }>();

const visible = ref<Record<string, number>>({});

function fileLabel(op: FileDiff["op"]): string {
  if (op === "create") return "新建";
  if (op === "delete") return "删除";
  return "修改";
}

function lineMark(kind: "add" | "del" | "ctx"): string {
  if (kind === "add") return "+";
  if (kind === "del") return "−";
  return " ";
}

function keyFor(file: FileDiff, index: number): string {
  return `${file.path}-${index}`;
}

function visibleLines(file: FileDiff, index: number): FileDiff["lines"] {
  const limit = visible.value[keyFor(file, index)] ?? DIFF_DISPLAY_LINES;
  return file.lines.slice(0, limit);
}

function hasMore(file: FileDiff, index: number): boolean {
  const limit = visible.value[keyFor(file, index)] ?? DIFF_DISPLAY_LINES;
  return file.lines.length > limit;
}

function expand(file: FileDiff, index: number): void {
  const key = keyFor(file, index);
  const next = (visible.value[key] ?? DIFF_DISPLAY_LINES) + DIFF_DISPLAY_LINES;
  visible.value = { ...visible.value, [key]: next };
}
</script>

<template>
  <p v-if="files.length === 0" class="empty">暂无改动</p>
  <div v-for="(file, index) in files" :key="keyFor(file, index)" class="diff" :class="file.op">
    <div class="diff-head">
      <span class="pill" :class="file.op">{{ fileLabel(file.op) }}</span>
      <span class="diff-path">{{ file.path }}</span>
      <span class="diff-stat">
        <span v-if="file.added" class="add">+{{ file.added }}</span>
        <span v-if="file.removed" class="del">−{{ file.removed }}</span>
      </span>
    </div>
    <div v-if="file.lines.length" class="diff-body">
      <div v-for="(line, lineIndex) in visibleLines(file, index)" :key="lineIndex" class="diff-line" :class="line.kind">
        <span class="mark">{{ lineMark(line.kind) }}</span>
        <span class="code">{{ line.text || " " }}</span>
      </div>
    </div>
    <p v-if="file.truncated" class="diff-note">服务端已截断过长 diff</p>
    <p v-else-if="hasMore(file, index)" class="diff-more-wrap">
      <button type="button" class="ghost diff-more" @click="expand(file, index)">展开更多</button>
    </p>
  </div>
</template>

<style scoped>
.empty {
  margin: 0;
  color: var(--text-muted);
}

.diff {
  margin: 12px 0;
  border: 1px solid var(--bg-divider);
  border-radius: 12px;
  overflow: hidden;
  background: var(--bg-elevated);
}

.diff-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  font-size: 13px;
}

.pill {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 12px;
  background: rgba(94, 196, 255, 0.15);
}

.pill.create {
  background: rgba(63, 185, 80, 0.2);
  color: #7ee787;
}

.pill.delete {
  background: rgba(248, 81, 73, 0.2);
  color: #ff7b72;
}

.diff-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}

.diff-stat {
  display: flex;
  gap: 8px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}

.diff-stat .add {
  color: #7ee787;
}

.diff-stat .del {
  color: #ff7b72;
}

.diff-body {
  max-height: 480px;
  overflow: auto;
  border-top: 1px solid var(--bg-divider);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.45;
}

.diff-line {
  display: flex;
  gap: 8px;
  padding: 0 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.diff-line.add {
  background: rgba(63, 185, 80, 0.18);
  color: #7ee787;
}

.diff-line.del {
  background: rgba(248, 81, 73, 0.18);
  color: #ff7b72;
}

.diff-line.ctx {
  color: var(--text-secondary);
}

.mark {
  width: 12px;
  flex: none;
}

.diff-note,
.diff-more-wrap {
  margin: 0;
  padding: 8px 12px;
  border-top: 1px solid var(--bg-divider);
  font-size: 12px;
  color: var(--text-muted);
}
</style>