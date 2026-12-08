<script setup lang="ts">
import { ref, watch } from "vue";
import { DIFF_DISPLAY_LINES, type FileDiff } from "@oh-my-cursor/protocol";

const props = withDefaults(
  defineProps<{
    files: FileDiff[];
    showEmpty?: boolean;
    compact?: boolean;
    actionable?: boolean;
    busyPath?: string;
  }>(),
  {
    showEmpty: true,
    compact: false,
    actionable: false,
    busyPath: "",
  },
);

const emit = defineEmits<{
  stage: [file: FileDiff];
  unstage: [file: FileDiff];
  discard: [file: FileDiff];
  quote: [payload: { file: FileDiff; selectedIndices: number[] }];
}>();

const visible = ref<Record<string, number>>({});
const selectedByFile = ref<Record<string, number[]>>({});
const anchorByFile = ref<Record<string, number>>({});

watch(
  () => props.files,
  () => {
    selectedByFile.value = {};
    anchorByFile.value = {};
  },
);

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
  return `${file.section ?? "all"}-${file.path}-${index}`;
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

function selectedList(file: FileDiff, index: number): number[] {
  return selectedByFile.value[keyFor(file, index)] ?? [];
}

function isLineSelected(file: FileDiff, index: number, lineIndex: number): boolean {
  return selectedList(file, index).includes(lineIndex);
}

function toggleLine(file: FileDiff, index: number, lineIndex: number, shiftKey: boolean): void {
  if (!props.actionable) return;
  const key = keyFor(file, index);
  const current = new Set(selectedByFile.value[key] ?? []);
  const anchor = anchorByFile.value[key];
  if (shiftKey && typeof anchor === "number") {
    const start = Math.min(anchor, lineIndex);
    const end = Math.max(anchor, lineIndex);
    for (let cursor = start; cursor <= end; cursor += 1) {
      current.add(cursor);
    }
  } else if (current.has(lineIndex)) {
    current.delete(lineIndex);
  } else {
    current.add(lineIndex);
  }
  anchorByFile.value = { ...anchorByFile.value, [key]: lineIndex };
  selectedByFile.value = { ...selectedByFile.value, [key]: [...current].sort((a, b) => a - b) };
}

function clearSelection(file: FileDiff, index: number): void {
  const key = keyFor(file, index);
  const next = { ...selectedByFile.value };
  delete next[key];
  selectedByFile.value = next;
}

function quoteFile(file: FileDiff, index: number): void {
  emit("quote", { file, selectedIndices: selectedList(file, index) });
}
</script>

<template>
  <p v-if="props.showEmpty && files.length === 0" class="empty">暂无改动</p>
  <div v-for="(file, index) in files" :key="keyFor(file, index)" class="diff" :class="[file.op, { compact: props.compact }]">
    <div class="diff-head">
      <span class="pill" :class="file.op">{{ fileLabel(file.op) }}</span>
      <span v-if="file.untracked" class="tag">未跟踪</span>
      <span class="diff-path" :title="file.path">{{ file.path }}</span>
      <span class="diff-stat">
        <span v-if="file.added" class="add">+{{ file.added }}</span>
        <span v-if="file.removed" class="del">−{{ file.removed }}</span>
      </span>
      <div v-if="props.actionable" class="diff-actions">
        <button
          v-if="selectedList(file, index).length > 0"
          type="button"
          class="act ghost"
          @click="clearSelection(file, index)"
        >
          清除选择
        </button>
        <button
          type="button"
          class="act ghost"
          :aria-label="`引用 ${file.path} 到对话`"
          @click="quoteFile(file, index)"
        >
          {{ selectedList(file, index).length > 0 ? `引用已选 ${selectedList(file, index).length} 行` : "引用到对话" }}
        </button>
        <button
          v-if="file.section === 'unstaged'"
          type="button"
          class="act ghost"
          :disabled="props.busyPath === file.path"
          :aria-label="`暂存 ${file.path}`"
          @click="emit('stage', file)"
        >
          暂存
        </button>
        <button
          v-if="file.section === 'staged'"
          type="button"
          class="act ghost"
          :disabled="props.busyPath === file.path"
          :aria-label="`取消暂存 ${file.path}`"
          @click="emit('unstage', file)"
        >
          取消暂存
        </button>
        <button
          v-if="file.section === 'unstaged'"
          type="button"
          class="act ghost danger"
          :disabled="props.busyPath === file.path"
          :aria-label="`撤销 ${file.path}`"
          @click="emit('discard', file)"
        >
          撤销
        </button>
      </div>
    </div>
    <div v-if="file.lines.length" class="diff-body">
      <div
        v-for="(line, lineIndex) in visibleLines(file, index)"
        :key="lineIndex"
        class="diff-line"
        :class="[line.kind, { selectable: props.actionable, selected: isLineSelected(file, index, lineIndex) }]"
        @click="toggleLine(file, index, lineIndex, $event.shiftKey)"
      >
        <span class="mark">{{ lineMark(line.kind) }}</span>
        <span class="code">{{ line.text || " " }}</span>
      </div>
    </div>
    <p v-if="hasMore(file, index)" class="diff-more-wrap">
      <button type="button" class="ghost diff-more" @click="expand(file, index)">
        展开更多（已显示 {{ visibleLines(file, index).length }} / {{ file.lines.length }} 行）
      </button>
    </p>
    <p v-if="file.truncated" class="diff-note">服务端已截断过长 diff</p>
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
  border-left-width: 3px;
  border-radius: 12px;
  overflow: hidden;
  background: var(--bg-elevated);
}

.diff.create {
  border-left-color: #3fb950;
}

.diff.delete {
  border-left-color: #f85149;
}

.diff.modify {
  border-left-color: #d4a017;
}

.diff-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  font-size: 13px;
  flex-wrap: wrap;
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

.tag {
  padding: 1px 6px;
  border-radius: 6px;
  font-size: 11px;
  color: var(--text-secondary);
  border: 1px solid var(--bg-divider);
}

.diff-path {
  flex: 1;
  min-width: 140px;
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

.diff-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.act {
  font-size: 12px;
  padding: 4px 8px;
  min-height: 28px;
}

.act.danger {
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

.diff.compact .diff-body {
  max-height: 280px;
}

.diff-line {
  display: flex;
  gap: 8px;
  padding: 0 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.diff-line.selectable {
  cursor: pointer;
}

.diff-line.selectable:hover {
  filter: brightness(1.12);
}

.diff-line.selected {
  box-shadow: inset 3px 0 0 var(--accent);
  background: rgba(62, 200, 255, 0.22);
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

.diff-line.add.selected,
.diff-line.del.selected,
.diff-line.ctx.selected {
  background: rgba(62, 200, 255, 0.22);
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