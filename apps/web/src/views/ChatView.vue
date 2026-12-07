<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { ImagePlus, Paperclip, Send, Square, X } from "lucide-vue-next";
import { DIFF_DISPLAY_LINES, formatUsageBrief, type ChatMode, type PlanSummary, type ViewFile, type ViewTool } from "@oh-my-cursor/protocol";
import { ApiError, listFiles, listPlans } from "../api";
import SettingsDialog from "../components/SettingsDialog.vue";
import { renderMarkdown } from "../markdown";
import { readRecentModels } from "../recentModels";
import { useSessionStore } from "../stores/session";

const store = useSessionStore();
const draft = ref("");
const notice = ref("");
const mentions = ref<string[]>([]);
const scroller = ref<HTMLElement | null>(null);
const imageInput = ref<HTMLInputElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const modelDraft = ref("");
const expandedTools = ref<Set<string>>(new Set());
const diffVisible = ref<Record<string, number>>({});
const recentModels = ref(readRecentModels());
const sessionPlans = ref<PlanSummary[]>([]);

watch(
  () => store.config?.model,
  (value) => {
    modelDraft.value = value ?? "";
  },
  { immediate: true },
);

watch(
  () => store.view,
  (items) => {
    for (const item of items) {
      for (const tool of item.tools) {
        if (tool.status === "running") expandedTools.value.add(tool.id);
      }
    }
  },
  { deep: true },
);
const modes: Array<{ id: ChatMode; label: string }> = [
  { id: "agent", label: "智能体" },
  { id: "plan", label: "计划" },
  { id: "ask", label: "提问" },
  { id: "review", label: "审查" },
  { id: "goal", label: "目标" },
  { id: "debug", label: "调试" },
];
const modeCopy: Record<ChatMode, { placeholder: string; send: string }> = {
  agent: { placeholder: "描述你想做的事，图片和文件可以直接粘贴", send: "发送" },
  plan: { placeholder: "描述你想先规划的事，图片和文件可以直接粘贴", send: "生成计划" },
  ask: { placeholder: "想了解哪一段代码，图片和文件可以直接粘贴", send: "提问" },
  review: { placeholder: "要审查的范围，可留空，也可以直接粘贴", send: "开始审查" },
  goal: { placeholder: "写下要做到的结果，图片和文件可以直接粘贴", send: "开始" },
  debug: { placeholder: "描述失败或要查的现象，图片和文件可以直接粘贴", send: "开始调试" },
};

const canSend = computed(
  () => !store.busy && (draft.value.trim().length > 0 || store.mode === "review" || store.pending.length > 0),
);

watch(
  () => store.view,
  async () => {
    await nextTick();
    const pane = scroller.value;
    if (pane) pane.scrollTop = pane.scrollHeight;
  },
  { deep: true },
);

function toolTitle(status: ViewTool["status"]): string {
  if (status === "running") return "正在执行";
  if (status === "error") return "失败";
  return "已完成";
}

function fileLabel(op: ViewFile["op"]): string {
  if (op === "create") return "已新建";
  if (op === "delete") return "已删除";
  return "已修改";
}

function toolSubtitle(tool: ViewTool): string {
  const args = tool.args;
  const filePath =
    args && typeof args === "object" && "path" in args && typeof (args as { path?: unknown }).path === "string"
      ? (args as { path: string }).path
      : "";
  return filePath ? `${tool.name} · ${filePath}` : tool.name;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    void submit();
    return;
  }
  if (event.key === "Escape" && store.busy) {
    event.preventDefault();
    void store.stop();
  }
}

function toggleTool(id: string): void {
  const next = new Set(expandedTools.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expandedTools.value = next;
}

function toolOpen(id: string, status: ViewTool["status"]): boolean {
  return expandedTools.value.has(id) || status === "running";
}

function diffKey(file: ViewFile, index: number): string {
  return `${file.path}-${index}`;
}

function visibleDiffLines(file: ViewFile, index: number) {
  const limit = diffVisible.value[diffKey(file, index)] ?? DIFF_DISPLAY_LINES;
  return file.lines.slice(0, limit);
}

function diffHasMore(file: ViewFile, index: number): boolean {
  const limit = diffVisible.value[diffKey(file, index)] ?? DIFF_DISPLAY_LINES;
  return file.lines.length > limit;
}

function expandDiff(file: ViewFile, index: number): void {
  const key = diffKey(file, index);
  const current = diffVisible.value[key] ?? DIFF_DISPLAY_LINES;
  diffVisible.value = { ...diffVisible.value, [key]: current + DIFF_DISPLAY_LINES };
}

async function saveModel(): Promise<void> {
  await store.saveModel(modelDraft.value);
  recentModels.value = readRecentModels();
}

function mentionQuery(text: string): string | null {
  const match = /(?:^|\s)@([^\s@]*)$/.exec(text);
  return match ? (match[1] ?? "") : null;
}

let mentionTimer = 0;
watch(mentions, async () => {
  await nextTick();
  const pane = scroller.value;
  if (!pane) return;
  const nearBottom = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 120;
  if (nearBottom) pane.scrollTop = pane.scrollHeight;
});

watch(draft, (value) => {
  window.clearTimeout(mentionTimer);
  const query = mentionQuery(value);
  if (query === null) {
    mentions.value = [];
    return;
  }
  mentionTimer = window.setTimeout(() => {
    void listFiles(query)
      .then((result) => {
        mentions.value = result.files;
      })
      .catch(() => {
        mentions.value = [];
      });
  }, 180);
});

function pickFile(rel: string): void {
  draft.value = draft.value.replace(/@([^\s@]*)$/, `@${rel} `);
  mentions.value = [];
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

async function onPaste(event: ClipboardEvent): Promise<void> {
  const files = pastedFiles(event.clipboardData).map(renamePaste);
  if (files.length === 0) return;
  event.preventDefault();
  notice.value = "";
  for (const file of files) {
    try {
      await store.attach(file);
    } catch (caught) {
      notice.value = caught instanceof ApiError ? caught.message : "文件无效";
      break;
    }
  }
}

async function onPick(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  notice.value = "";
  try {
    await store.attach(file);
  } catch (caught) {
    notice.value = caught instanceof ApiError ? caught.message : "文件无效";
  }
}

async function submit(): Promise<void> {
  const text = draft.value;
  if (await store.send(text)) {
    draft.value = "";
    notice.value = "";
    mentions.value = [];
  }
}

async function refreshPlans(): Promise<void> {
  if (!store.sessionId) {
    sessionPlans.value = [];
    return;
  }
  try {
    sessionPlans.value = await listPlans(store.sessionId);
  } catch {
    sessionPlans.value = [];
  }
}

function planHref(index: number): string {
  const item = store.view[index];
  if (!item || item.role !== "assistant") return "";
  let prompt = "";
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const prev = store.view[cursor];
    if (prev?.role === "user") {
      prompt = prev.mode === "plan" ? prev.text : "";
      break;
    }
  }
  if (!prompt) return "";
  let seen = 0;
  let pending = "";
  for (let cursor = 0; cursor < index; cursor += 1) {
    const current = store.view[cursor];
    if (current?.role === "user" && current.mode === "plan") pending = current.text;
    else if (current?.role === "assistant" && pending) {
      if (pending === prompt) seen += 1;
      pending = "";
    }
  }
  const match = sessionPlans.value
    .filter((plan) => plan.prompt === prompt)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[seen];
  return match ? `/plans/${match.id}` : "";
}

onMounted(() => {
  void refreshPlans();
});

watch(
  () => [store.sessionId, store.status] as const,
  () => {
    void refreshPlans();
  },
);

function modeLabel(mode: ChatMode | undefined): string {
  if (mode === "plan") return "计划";
  if (mode === "ask") return "提问";
  if (mode === "review") return "审查";
  if (mode === "goal") return "目标";
  if (mode === "debug") return "调试";
  return "";
}

function lineMark(kind: "add" | "del" | "ctx"): string {
  if (kind === "add") return "+";
  if (kind === "del") return "-";
  return " ";
}
</script>

<template>
  <section class="chat">
    <div ref="scroller" class="transcript" aria-live="polite">
      <p v-if="store.wsNotice" class="ws">{{ store.wsNotice }}</p>
      <p v-if="store.view.length === 0" class="empty">在下方输入，开始对话</p>
      <article v-for="(item, index) in store.view" :key="item.id" class="item" :class="item.role">
        <div v-if="item.role === 'assistant' && item.text" class="markdown" v-html="renderMarkdown(item.text)" />
        <a v-if="planHref(index)" class="ghost plan-open" :href="planHref(index)" target="_blank" rel="noopener noreferrer">打开</a>
        <p v-if="item.role === 'user' && modeLabel(item.mode)" class="mode-tag">{{ modeLabel(item.mode) }}</p>
        <div v-if="item.role === 'user' && item.attachments.length" class="bubbles">
          <template v-for="file in item.attachments" :key="file.id">
            <img v-if="file.kind === 'image'" class="preview" :src="`/api/attachments/${file.id}`" :alt="file.name" />
            <span class="chip">{{ file.name }}</span>
          </template>
        </div>
        <p v-if="item.role !== 'assistant' && item.text" class="plain">{{ item.text }}</p>
        <template v-for="tool in item.tools" :key="tool.id">
          <button type="button" class="tool" @click="toggleTool(tool.id)">
            <div class="tool-title">{{ toolOpen(tool.id, tool.status) ? "▾" : "▸" }} {{ toolTitle(tool.status) }}</div>
            <div class="tool-sub">{{ toolSubtitle(tool) }}</div>
            <pre v-if="toolOpen(tool.id, tool.status)" class="tool-body">{{ JSON.stringify(tool.args, null, 2) }}</pre>
            <pre v-if="toolOpen(tool.id, tool.status) && tool.output" class="tool-body">{{ tool.output }}</pre>
          </button>
        </template>
        <p v-if="item.usageTurn" class="usage">本轮 {{ formatUsageBrief(item.usageTurn) }}</p>
        <div v-for="(file, index) in item.files" :key="`${file.op}-${file.path}-${index}`" class="diff" :class="file.op">
          <div class="diff-head">
            <span class="pill" :class="file.op">{{ fileLabel(file.op) }}</span>
            <span class="diff-path">{{ file.path }}</span>
            <span class="diff-stat">
              <span v-if="file.added" class="add">+{{ file.added }}</span>
              <span v-if="file.removed" class="del">−{{ file.removed }}</span>
            </span>
          </div>
          <div v-if="file.lines.length" class="diff-body">
            <div
              v-for="(line, lineIndex) in visibleDiffLines(file, index)"
              :key="lineIndex"
              class="diff-line"
              :class="line.kind"
            >
              <span class="mark">{{ lineMark(line.kind) }}</span>
              <span class="code">{{ line.text || " " }}</span>
            </div>
          </div>
          <p v-if="file.truncated" class="diff-note">仅显示前 {{ DIFF_DISPLAY_LINES }} 行（文件过长）</p>
          <button v-else-if="diffHasMore(file, index)" type="button" class="ghost diff-more" @click="expandDiff(file, index)">
            展开更多
          </button>
        </div>
      </article>
    </div>
    <div class="dock">
      <p v-if="store.othersRunning" class="usage dock-usage">另有 {{ store.othersRunning }} 个会话正在改这个仓库</p>
      <form class="composer" @submit.prevent="submit">
        <p v-if="store.usageLine" class="usage meter">{{ store.usageLine }}</p>
        <div class="mode-row" role="tablist" aria-label="对话模式">
          <button
            v-for="item in modes"
            :key="item.id"
            type="button"
            class="mode"
            :class="{ active: store.mode === item.id }"
            @click="store.mode = item.id"
          >
            {{ item.label }}
          </button>
          <label class="model-inline">
            <span class="sr">模型</span>
            <input
              v-model="modelDraft"
              class="model"
              placeholder="模型"
              aria-label="模型"
              list="recent-models"
              @blur="saveModel"
            />
            <datalist id="recent-models">
              <option v-for="name in recentModels" :key="name" :value="name" />
            </datalist>
          </label>
        </div>
        <div v-if="store.pending.length" class="pending">
          <span v-for="file in store.pending" :key="file.id" class="chip">
            {{ file.name }}
            <button type="button" class="icon" :aria-label="`移除 ${file.name}`" @click="store.detach(file.id)">
              <X :size="12" aria-hidden="true" />
            </button>
          </span>
        </div>
        <textarea
          v-model="draft"
          rows="2"
          :placeholder="modeCopy[store.mode].placeholder"
          @keydown="onKeydown"
          @paste="onPaste"
        />
        <ul v-if="mentions.length" class="mentions">
          <li v-for="file in mentions" :key="file">
            <button type="button" class="mention" @click="pickFile(file)">{{ file }}</button>
          </li>
        </ul>
        <p v-if="notice" class="form-error">{{ notice }}</p>
        <div class="actions">
          <div class="attach">
            <button type="button" class="ghost" @click="imageInput?.click()">
              <ImagePlus :size="15" aria-hidden="true" />
              图片
            </button>
            <button type="button" class="ghost" @click="fileInput?.click()">
              <Paperclip :size="15" aria-hidden="true" />
              文件
            </button>
            <input ref="imageInput" class="hidden" type="file" accept="image/png,image/jpeg,image/gif,image/webp" @change="onPick" />
            <input ref="fileInput" class="hidden" type="file" @change="onPick" />
          </div>
          <button type="button" class="ghost" :disabled="!store.busy" @click="store.stop()">
            <Square :size="15" aria-hidden="true" />
            停止
          </button>
          <button type="submit" class="send" :disabled="!canSend">
            <Send :size="15" aria-hidden="true" />
            {{ modeCopy[store.mode].send }}
          </button>
        </div>
      </form>
    </div>
    <SettingsDialog v-if="store.settingsOpen" @close="store.settingsOpen = false" />
  </section>
</template>

<style scoped>
.chat {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.transcript {
  flex: 1;
  overflow: auto;
  display: flex;
  flex-direction: column;
  padding: 48px 24px 12px;
}

.transcript:has(.empty) {
  justify-content: center;
}

.empty {
  margin: 0;
  text-align: center;
  color: var(--text-secondary);
  font-size: 18px;
  letter-spacing: 0.04em;
}

.item {
  width: min(760px, 100%);
  margin: 0 auto 22px;
  word-break: break-word;
}

.item.user {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
}

.item.user .plain {
  max-width: 80%;
  background: linear-gradient(180deg, rgba(62, 200, 255, 0.16), rgba(62, 200, 255, 0.08));
  border: 1px solid rgba(62, 200, 255, 0.28);
  border-radius: 16px;
  padding: 12px 16px;
}

.item.assistant {
  font-size: 15px;
  line-height: 1.7;
}

.item.error .plain {
  color: #d98a8a;
}

.plain {
  margin: 0;
  white-space: pre-wrap;
}

.tool,
.diff {
  margin-top: 12px;
  padding: 10px 14px;
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider);
  border-radius: 12px;
}

.diff {
  padding: 0;
  overflow: hidden;
  border-left-width: 3px;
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
  gap: 10px;
  padding: 8px 12px;
}

.pill {
  font-size: 12px;
  font-weight: 600;
}

.pill.create,
.add {
  color: #7ee787;
}

.pill.delete,
.del {
  color: #ff7b72;
}

.pill.modify {
  color: #e3b341;
}

.diff-path {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: var(--text);
}

.diff-stat {
  margin-left: auto;
  display: flex;
  gap: 8px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}

.diff-body {
  max-height: 280px;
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

.tool {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  width: 100%;
  margin: 6px 0;
  padding: 8px 10px;
  border: 1px solid var(--bg-divider);
  border-radius: 10px;
  background: transparent;
  text-align: left;
}

.tool-body {
  margin: 0;
  font-size: 12px;
  overflow: auto;
  max-height: 160px;
  color: var(--text-secondary);
}

.usage,
.ws,
.diff-note {
  color: var(--text-muted);
  font-size: 12px;
}

.plan-open {
  margin-top: 8px;
}

.meter {
  margin: 0;
  color: var(--text-secondary);
  font-size: 12px;
  letter-spacing: 0.01em;
}

.model-inline {
  margin-left: auto;
  display: flex;
  align-items: center;
}

.sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
}

.model {
  width: 13rem;
  padding: 4px 8px;
  border-radius: 8px;
  border: 1px solid var(--bg-divider);
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
}

.diff-more {
  margin-top: 6px;
}

.tool-title {
  flex: none;
  color: var(--text-muted);
  font-size: 12px;
}

.tool-sub,
.file {
  color: var(--text-secondary);
}

.dock {
  flex: none;
  padding: 8px 24px 28px;
}

.composer {
  width: min(760px, 100%);
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px 14px 12px 18px;
  background: rgba(12, 20, 36, 0.9);
  border: 1px solid var(--bg-divider);
  border-radius: 18px;
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.28);
}

.composer:focus-within {
  border-color: var(--accent);
  box-shadow:
    0 0 0 3px rgba(62, 200, 255, 0.14),
    0 16px 40px rgba(0, 0, 0, 0.28);
}

textarea {
  width: 100%;
  resize: none;
  min-height: 52px;
  max-height: 180px;
  background: transparent;
  border: 0;
  padding: 4px 0;
}

textarea:focus {
  outline: none;
}

.actions {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 8px;
}

.attach {
  display: flex;
  gap: 4px;
  margin-right: auto;
}

.mode-row,
.pending {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.mode,
.chip,
.mention {
  border: 0;
  background: transparent;
  color: var(--text-secondary);
}

.mode {
  height: 28px;
  padding: 0 10px;
  border-radius: 999px;
}

.mode.active {
  background: rgba(62, 200, 255, 0.16);
  color: var(--accent-strong);
}

.chip,
.mode-tag {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-secondary);
  background: var(--bg-main);
  border-radius: 999px;
  padding: 4px 10px;
}

.icon {
  display: inline-flex;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  padding: 0;
}

.preview {
  display: block;
  max-width: min(240px, 100%);
  max-height: 160px;
  border-radius: 12px;
}

.bubbles {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  margin-bottom: 8px;
}

.mode-tag {
  margin: 0 0 6px;
  font-size: 12px;
}

.mentions {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 160px;
  overflow: auto;
  border-top: 1px solid var(--bg-divider);
}

.mention {
  width: 100%;
  text-align: left;
  padding: 6px 2px;
}

.mention:hover {
  color: var(--text);
}

.hidden {
  display: none;
}

.form-error {
  margin: 0;
  color: #d98a8a;
}

.build {
  margin: 0 0 8px auto;
}

@media (max-width: 720px) {
  .transcript {
    padding: 28px 16px 8px;
  }

  .dock {
    padding: 8px 12px 16px;
  }
}
</style>
