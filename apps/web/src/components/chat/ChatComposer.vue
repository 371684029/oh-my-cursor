<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from "vue";
import { ArrowUp, ChevronDown, ImagePlus, Paperclip, Square, X } from "lucide-vue-next";
import type { AttachmentMeta, ChatMode } from "@oh-my-cursor/protocol";

const props = defineProps<{
  modelValue: string;
  mode: ChatMode;
  busy: boolean;
  pending: AttachmentMeta[];
  mentions: string[];
  notice: string;
  othersRunning: number;
  usageLine: string;
  usagePercent: number | null;
  apiTyping?: boolean;
}>();

const emit = defineEmits<{
  (e: "update:modelValue", value: string): void;
  (e: "update:mode", value: ChatMode): void;
  (e: "submit"): void;
  (e: "stop"): void;
  (e: "attach", file: File): void;
  (e: "detach", id: string): void;
  (e: "pickFile", rel: string): void;
  (e: "clearMentions"): void;
  (e: "recallLast"): void;
  (e: "compositionStart"): void;
  (e: "compositionEnd"): void;
}>();

const composerInput = ref<HTMLTextAreaElement | null>(null);
const imageInput = ref<HTMLInputElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const modeMenuOpen = ref(false);
const modePopoverRef = ref<HTMLElement | null>(null);

const modes: Array<{ id: ChatMode; label: string; desc: string }> = [
  { id: "agent", label: "智能体", desc: "直接读写文件并执行命令" },
  { id: "plan", label: "计划", desc: "先生成分步方案，确认后执行" },
  { id: "ask", label: "提问", desc: "只读分析代码与解答疑问" },
  { id: "review", label: "审查", desc: "审阅改动与潜在边界问题" },
  { id: "goal", label: "目标", desc: "围绕最终结果持续推进" },
  { id: "debug", label: "调试", desc: "排查报错日志并定位根因" },
];

const modeCopy: Record<ChatMode, { placeholder: string; send: string }> = {
  agent: { placeholder: "描述你想做的事，支持 @ 引用文件或粘贴图片…", send: "发送" },
  plan: { placeholder: "描述需要规划的任务，先输出可执行计划…", send: "生成计划" },
  ask: { placeholder: "询问代码逻辑、架构或模块细节…", send: "提问" },
  review: { placeholder: "输入审查范围（可留空直接审阅当前变更）…", send: "开始审查" },
  goal: { placeholder: "写下期望达成的最终目标…", send: "开始" },
  debug: { placeholder: "粘贴报错信息或描述待排查的现象…", send: "开始调试" },
};

const currentModeMeta = computed(() => modes.find((item) => item.id === props.mode) ?? modes[0]!);
const canSend = computed(
  () => !props.busy && (props.modelValue.trim().length > 0 || props.mode === "review" || props.pending.length > 0),
);
const composerRows = computed(() => Math.min(9, Math.max(2, props.modelValue.split("\n").length)));

function focusEnd(): void {
  void nextTick(() => {
    const el = composerInput.value;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  });
}

defineExpose({ focusEnd });

function cycleMode(step = 1): void {
  const idx = modes.findIndex((item) => item.id === props.mode);
  const next = modes[(idx + step + modes.length) % modes.length];
  if (next) emit("update:mode", next.id);
}

function selectMode(modeId: ChatMode): void {
  emit("update:mode", modeId);
  modeMenuOpen.value = false;
  composerInput.value?.focus();
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Tab" && event.shiftKey) {
    event.preventDefault();
    cycleMode(1);
    return;
  }
  if (event.key === "ArrowUp" && props.modelValue.length === 0 && !event.metaKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    emit("recallLast");
    return;
  }
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    emit("submit");
    return;
  }
  if (event.key === "Escape") {
    if (modeMenuOpen.value) {
      event.preventDefault();
      modeMenuOpen.value = false;
      return;
    }
    if (props.mentions.length > 0) {
      event.preventDefault();
      emit("clearMentions");
      return;
    }
    if (props.busy) {
      event.preventDefault();
      emit("stop");
    }
  }
}

function pastedFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const found: File[] = [];
  for (const file of data.files) found.push(file);
  if (found.length > 0) return found;
  for (const item of data.items) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file) found.push(file);
  }
  return found;
}

function renamePaste(file: File): File {
  const generic = !file.name || file.name === "image.png" || file.name === "blob" || file.name === "untitled";
  if (!generic) return file;
  const type = file.type || "application/octet-stream";
  const ext =
    type === "image/jpeg" ? "jpg" : type === "image/gif" ? "gif" : type === "image/webp" ? "webp" : type.startsWith("image/") ? "png" : "bin";
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(8, 14);
  const name = type.startsWith("image/") ? `粘贴图片-${stamp}.${ext}` : `粘贴文件-${stamp}.${ext}`;
  return new File([file], name, { type });
}

function onPaste(event: ClipboardEvent): void {
  const files = pastedFiles(event.clipboardData).map(renamePaste);
  if (files.length === 0) return;
  event.preventDefault();
  for (const file of files) {
    emit("attach", file);
  }
}

function onPick(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  emit("attach", file);
}

function onDocumentClick(event: MouseEvent): void {
  if (!modeMenuOpen.value) return;
  const root = modePopoverRef.value;
  if (root && !root.contains(event.target as Node)) {
    modeMenuOpen.value = false;
  }
}

onMounted(() => {
  document.addEventListener("mousedown", onDocumentClick);
});

onUnmounted(() => {
  document.removeEventListener("mousedown", onDocumentClick);
});
</script>

<template>
  <div class="dock">
    <div v-if="othersRunning || usageLine || apiTyping" class="dock-meta">
      <span v-if="apiTyping" class="dock-api-typing" data-testid="api-typing-indicator">API 正在输入…</span>
      <span v-if="othersRunning" class="dock-warn">另有 {{ othersRunning }} 个会话正在修改当前仓库</span>
      <span v-if="usageLine" class="meter tabular-nums">{{ usageLine }}</span>
      <span v-if="usagePercent !== null" class="meter-track" :title="`上下文占比约 ${usagePercent}%`">
        <span class="meter-fill" :style="{ width: `${usagePercent}%` }" />
      </span>
    </div>

    <form class="composer" @submit.prevent="emit('submit')">
      <div v-if="pending.length" class="pending">
        <span v-for="file in pending" :key="file.id" class="chip">
          {{ file.name }}
          <button type="button" class="icon" :aria-label="`移除 ${file.name}`" @click="emit('detach', file.id)">
            <X :size="12" aria-hidden="true" />
          </button>
        </span>
      </div>

      <textarea
        ref="composerInput"
        :value="modelValue"
        :rows="composerRows"
        :placeholder="modeCopy[mode].placeholder"
        @input="emit('update:modelValue', ($event.target as HTMLTextAreaElement).value)"
        @compositionstart="emit('compositionStart')"
        @compositionend="emit('compositionEnd')"
        @keydown="onKeydown"
        @paste="onPaste"
      />

      <ul v-if="mentions.length" class="mentions">
        <li v-for="file in mentions" :key="file">
          <button type="button" class="mention" @click="emit('pickFile', file)">{{ file }}</button>
        </li>
      </ul>

      <p v-if="notice" class="form-error">{{ notice }}</p>

      <div class="composer-bar">
        <div class="bar-left">
          <div ref="modePopoverRef" class="mode-wrap">
            <button
              type="button"
              class="mode-trigger"
              data-testid="mode-trigger"
              :aria-expanded="modeMenuOpen"
              title="切换模式 (Shift+Tab)"
              @click="modeMenuOpen = !modeMenuOpen"
            >
              <span>{{ currentModeMeta.label }}</span>
              <ChevronDown :size="13" aria-hidden="true" />
            </button>
            <div v-if="modeMenuOpen" class="mode-popover" role="menu" data-testid="mode-menu">
              <button
                v-for="item in modes"
                :key="item.id"
                type="button"
                class="mode-option"
                :class="{ active: mode === item.id }"
                role="menuitemradio"
                :aria-checked="mode === item.id"
                @click="selectMode(item.id)"
              >
                <span class="mode-option-label">{{ item.label }}</span>
                <span class="mode-option-desc">{{ item.desc }}</span>
              </button>
              <div class="mode-popover-foot">
                <span>快捷切换</span>
                <span class="kbd-hint">Shift+Tab</span>
              </div>
            </div>
          </div>
        </div>

        <div class="bar-right">
          <button type="button" class="icon-btn" title="添加图片" aria-label="添加图片" @click="imageInput?.click()">
            <ImagePlus :size="15" aria-hidden="true" />
          </button>
          <button type="button" class="icon-btn" title="添加文件" aria-label="添加文件" @click="fileInput?.click()">
            <Paperclip :size="15" aria-hidden="true" />
          </button>
          <input ref="imageInput" class="hidden" type="file" accept="image/png,image/jpeg,image/gif,image/webp" @change="onPick" />
          <input ref="fileInput" class="hidden" type="file" @change="onPick" />

          <button
            v-if="busy"
            type="button"
            class="stop-circle"
            title="停止 (Esc)"
            aria-label="停止"
            @click="emit('stop')"
          >
            <Square :size="12" aria-hidden="true" />
          </button>
          <button
            v-else
            type="submit"
            class="send-circle"
            :disabled="!canSend"
            :title="`${modeCopy[mode].send} (Ctrl+Enter)`"
            :aria-label="modeCopy[mode].send"
          >
            <ArrowUp :size="15" aria-hidden="true" />
          </button>
        </div>
      </div>
    </form>
  </div>
</template>

<style scoped>
.dock {
  flex: none;
  padding: 6px 28px 20px;
}

.dock-meta {
  width: min(780px, 100%);
  margin: 0 auto 6px;
  padding: 0 4px;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.dock-api-typing {
  color: var(--accent);
  font-size: 12px;
  font-weight: 500;
}

.dock-warn {
  color: var(--amber);
  font-size: 12px;
}

.meter {
  color: var(--text-muted);
  font-size: 11.5px;
  margin-left: auto;
}

.meter-track {
  width: 64px;
  height: 3px;
  border-radius: 99px;
  background: var(--bg-divider);
  overflow: hidden;
  flex: none;
}

.meter-fill {
  display: block;
  height: 100%;
  background: var(--text-secondary);
  border-radius: 99px;
}

.composer {
  width: min(780px, 100%);
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 12px 10px 14px;
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider);
  border-radius: 12px;
  transition: border-color 130ms ease, box-shadow 130ms ease;
}

.composer:focus-within {
  border-color: var(--bg-divider-strong);
  box-shadow: 0 0 0 1px rgba(94, 162, 255, 0.25);
}

textarea {
  width: 100%;
  resize: none;
  min-height: 48px;
  max-height: 200px;
  background: transparent;
  border: 0;
  padding: 2px 0;
  font-size: 14px;
  line-height: 1.55;
  color: var(--text);
}

textarea::placeholder {
  color: var(--text-muted);
}

textarea:focus {
  outline: none;
}

.composer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 2px;
}

.bar-left,
.bar-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

.mode-wrap {
  position: relative;
}

.mode-trigger {
  height: 28px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px solid var(--bg-divider);
  background: rgba(255, 255, 255, 0.03);
  color: var(--text);
  font-size: 12.5px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  transition: background-color 110ms ease, border-color 110ms ease;
}

.mode-trigger:hover {
  background: var(--bg-hover);
  border-color: var(--bg-divider-strong);
}

.mode-popover {
  position: absolute;
  left: 0;
  bottom: calc(100% + 6px);
  z-index: 30;
  width: 248px;
  padding: 5px;
  border-radius: 10px;
  border: 1px solid var(--bg-divider-strong);
  background: var(--bg-elevated);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.52);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mode-option {
  width: 100%;
  padding: 7px 9px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.mode-option:hover {
  background: var(--bg-hover);
}

.mode-option.active {
  background: var(--bg-active);
}

.mode-option-label {
  color: var(--text);
  font-size: 12.5px;
  font-weight: 500;
}

.mode-option-desc {
  color: var(--text-muted);
  font-size: 11.5px;
}

.mode-popover-foot {
  margin-top: 4px;
  padding: 6px 9px 3px;
  border-top: 1px solid var(--bg-divider);
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--text-muted);
  font-size: 11px;
}

.send-circle,
.stop-circle {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  transition: background-color 120ms ease, transform 100ms ease, opacity 120ms ease;
}

.send-circle {
  background: #f3f5f8;
  color: #0f1115;
}

.send-circle:hover:not(:disabled) {
  background: #ffffff;
}

.stop-circle {
  background: rgba(248, 113, 113, 0.16);
  border: 1px solid rgba(248, 113, 113, 0.42);
  color: var(--red);
}

.stop-circle:hover {
  background: rgba(248, 113, 113, 0.25);
}

.pending {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-secondary);
  background: var(--bg-main);
  border: 1px solid var(--bg-divider);
  border-radius: 6px;
  padding: 3px 8px;
  font-size: 12px;
}

.icon {
  display: inline-flex;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  padding: 0;
}

.mentions {
  list-style: none;
  margin: 0;
  padding: 4px 0 0;
  max-height: 160px;
  overflow: auto;
  border-top: 1px solid var(--bg-divider);
}

.mention {
  width: 100%;
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  text-align: left;
  padding: 5px 6px;
  border-radius: 5px;
  font-family: var(--font-mono);
  font-size: 12px;
}

.mention:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.hidden {
  display: none;
}

.form-error {
  margin: 0;
  color: var(--red);
  font-size: 12.5px;
}
</style>
