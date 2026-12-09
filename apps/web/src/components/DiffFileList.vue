<script setup lang="ts">
import { ref, watch } from "vue";
import { ChevronDown, ChevronRight } from "lucide-vue-next";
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
const collapsed = ref<Record<string, boolean>>({});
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

function isCollapsed(file: FileDiff, index: number): boolean {
  return Boolean(collapsed.value[keyFor(file, index)]);
}

function toggleCollapse(file: FileDiff, index: number): void {
  const key = keyFor(file, index);
  collapsed.value = { ...collapsed.value, [key]: !collapsed.value[key] };
}

function hasLineNumbers(file: FileDiff): boolean {
  return file.lines.some((line) => line.oldLine !== undefined || line.newLine !== undefined);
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
      <button
        v-if="props.compact && file.lines.length"
        type="button"
        class="fold-btn"
        :aria-label="isCollapsed(file, index) ? '展开差异' : '折叠差异'"
        @click="toggleCollapse(file, index)"
      >
        <ChevronRight v-if="isCollapsed(file, index)" :size="14" aria-hidden="true" />
        <ChevronDown v-else :size="14" aria-hidden="true" />
      </button>
      <span class="op-label" :class="file.op">{{ fileLabel(file.op) }}</span>
      <span v-if="file.untracked" class="tag">未跟踪</span>
      <span class="diff-path" :title="file.path">{{ file.path }}</span>
      <span class="diff-stat tabular-nums">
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
    <div v-if="file.lines.length && !isCollapsed(file, index)" class="diff-body">
      <div
        v-for="(line, lineIndex) in visibleLines(file, index)"
        :key="lineIndex"
        class="diff-line"
        :class="[line.kind, { selectable: props.actionable, selected: isLineSelected(file, index, lineIndex) }]"
        @click="toggleLine(file, index, lineIndex, $event.shiftKey)"
      >
        <template v-if="hasLineNumbers(file)">
          <span class="ln tabular-nums">{{ line.oldLine ?? "" }}</span>
          <span class="ln tabular-nums">{{ line.newLine ?? "" }}</span>
        </template>
        <span class="mark">{{ lineMark(line.kind) }}</span>
        <span class="code">{{ line.text || " " }}</span>
      </div>
    </div>
    <p v-if="hasMore(file, index) && !isCollapsed(file, index)" class="diff-more-wrap">
      <button type="button" class="ghost diff-more" @click="expand(file, index)">
        展开更多（已显示 {{ visibleLines(file, index).length }} / {{ file.lines.length }} 行）
      </button>
    </p>
    <p v-if="file.truncated && !isCollapsed(file, index)" class="diff-note">服务端已截断过长 diff</p>
  </div>
</template>

<style scoped>
.empty {
  margin: 0;
  color: var(--text-muted);
  font-size: 13px;
}

.diff {
  margin: 0 0 12px;
  border: 1px solid var(--bg-divider);
  border-radius: 9px;
  overflow: hidden;
  background: var(--bg-elevated);
}

.diff.compact {
  margin: 10px 0;
}

.diff-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 11px;
  background: #17191d;
  font-size: 12.5px;
  flex-wrap: wrap;
}

.fold-btn {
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

.fold-btn:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.op-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--amber);
  flex: none;
}

.op-label.create {
  color: var(--green);
}

.op-label.delete {
  color: var(--red);
}

.tag {
  font-size: 11px;
  color: var(--text-muted);
}

.diff-path {
  flex: 1;
  min-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text);
}

.diff-stat {
  display: flex;
  gap: 7px;
  font-family: var(--font-mono);
  font-size: 11.5px;
}

.diff-stat .add {
  color: var(--green);
}

.diff-stat .del {
  color: var(--red);
}

.diff-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.act {
  font-size: 12px;
  padding: 0 8px;
  height: 26px;
}

.act.danger {
  color: var(--red);
}

.diff-body {
  max-height: 540px;
  overflow: auto;
  border-top: 1px solid var(--bg-divider);
  background: #111214;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.5;
}

.diff.compact .diff-body {
  max-height: 280px;
}

.diff-line {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 0 12px 0 8px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.diff-line.selectable {
  cursor: pointer;
}

.diff-line.selectable:hover {
  filter: brightness(1.1);
}

.diff-line.selected {
  box-shadow: inset 2px 0 0 var(--accent);
}

.diff-line.add {
  background: rgba(74, 222, 128, 0.11);
  color: #86efac;
}

.diff-line.del {
  background: rgba(248, 113, 113, 0.12);
  color: #fca5a5;
}

.diff-line.ctx {
  color: var(--text-secondary);
}

.diff-line.add.selected,
.diff-line.del.selected,
.diff-line.ctx.selected {
  background: rgba(94, 162, 255, 0.18);
}

.ln {
  width: 34px;
  flex: none;
  text-align: right;
  color: var(--text-muted);
  font-size: 11px;
  user-select: none;
  padding-right: 4px;
}

.mark {
  width: 12px;
  flex: none;
  user-select: none;
  opacity: 0.85;
}

.code {
  flex: 1;
  min-width: 0;
}

.diff-note,
.diff-more-wrap {
  margin: 0;
  padding: 8px 12px;
  border-top: 1px solid var(--bg-divider);
  font-size: 12px;
  color: var(--text-muted);
  background: #141518;
}
</style>