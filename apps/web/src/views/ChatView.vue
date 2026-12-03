<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { ImagePlus, Paperclip, Send, Square, X } from "lucide-vue-next";
import type { ChatMode, ViewFile, ViewTool } from "@oh-my-cursor/protocol";
import { ApiError, listFiles } from "../api";
import SettingsDialog from "../components/SettingsDialog.vue";
import { renderMarkdown } from "../markdown";
import { useSessionStore } from "../stores/session";

const store = useSessionStore();
const draft = ref("");
const notice = ref("");
const mentions = ref<string[]>([]);
const scroller = ref<HTMLElement | null>(null);
const imageInput = ref<HTMLInputElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const modes: Array<{ id: ChatMode; label: string }> = [
  { id: "agent", label: "智能体" },
  { id: "plan", label: "计划" },
  { id: "ask", label: "提问" },
  { id: "review", label: "审查" },
];
const modeCopy: Record<ChatMode, { placeholder: string; send: string }> = {
  agent: { placeholder: "描述你想做的事", send: "发送" },
  plan: { placeholder: "描述你想先规划的事", send: "生成计划" },
  ask: { placeholder: "想了解哪一段代码", send: "提问" },
  review: { placeholder: "要审查的范围，可留空", send: "开始审查" },
};

const canSend = computed(
  () => !store.busy && (draft.value.trim().length > 0 || store.mode === "review" || store.pending.length > 0),
);
const canBuild = computed(() => {
  const users = store.view.filter((item) => item.role === "user");
  const last = users[users.length - 1];
  return Boolean(last?.mode === "plan" && !store.busy && store.status === "done");
});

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
  }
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

async function buildPlan(): Promise<void> {
  if (await store.send("请按上一条计划执行。", "agent")) notice.value = "";
}

function modeLabel(mode: ChatMode | undefined): string {
  if (mode === "plan") return "计划";
  if (mode === "ask") return "提问";
  if (mode === "review") return "审查";
  return "";
}
</script>

<template>
  <section class="chat">
    <div ref="scroller" class="transcript" aria-live="polite">
      <p v-if="store.view.length === 0" class="empty">在下方输入，开始对话</p>
      <article v-for="item in store.view" :key="item.id" class="item" :class="item.role">
        <div v-if="item.role === 'assistant' && item.text" class="markdown" v-html="renderMarkdown(item.text)" />
        <p v-if="item.role === 'user' && modeLabel(item.mode)" class="mode-tag">{{ modeLabel(item.mode) }}</p>
        <div v-if="item.role === 'user' && item.attachments.length" class="bubbles">
          <template v-for="file in item.attachments" :key="file.id">
            <img v-if="file.kind === 'image'" class="preview" :src="`/api/attachments/${file.id}`" :alt="file.name" />
            <span class="chip">{{ file.name }}</span>
          </template>
        </div>
        <p v-if="item.role !== 'assistant' && item.text" class="plain">{{ item.text }}</p>
        <div v-for="tool in item.tools" :key="tool.id" class="tool">
          <div class="tool-title">{{ toolTitle(tool.status) }}</div>
          <div class="tool-sub">{{ toolSubtitle(tool) }}</div>
        </div>
        <div v-for="(file, index) in item.files" :key="`${file.op}-${file.path}-${index}`" class="file">
          {{ fileLabel(file.op) }} {{ file.path }}
        </div>
      </article>
    </div>
    <div class="dock">
      <button v-if="canBuild" type="button" class="ghost build" @click="buildPlan()">按此执行</button>
      <form class="composer" @submit.prevent="submit">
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
        </div>
        <div v-if="store.pending.length" class="pending">
          <span v-for="file in store.pending" :key="file.id" class="chip">
            {{ file.name }}
            <button type="button" class="icon" :aria-label="`移除 ${file.name}`" @click="store.detach(file.id)">
              <X :size="12" aria-hidden="true" />
            </button>
          </span>
        </div>
        <textarea v-model="draft" rows="2" :placeholder="modeCopy[store.mode].placeholder" @keydown="onKeydown" />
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
  color: var(--text-muted);
  font-size: 15px;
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
  background: var(--bg-hover);
  border-radius: 14px;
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
.file {
  margin-top: 12px;
  padding: 10px 14px;
  background: var(--bg-sidebar);
  border: 1px solid var(--bg-divider);
  border-radius: 12px;
}

.tool {
  display: flex;
  align-items: baseline;
  gap: 10px;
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
  background: var(--bg-sidebar);
  border: 1px solid var(--bg-divider);
  border-radius: 16px;
}

.composer:focus-within {
  border-color: var(--accent);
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
  background: var(--bg-hover);
  color: var(--text);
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
