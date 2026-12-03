<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import { Send, Square } from "lucide-vue-next";
import type { ViewFile, ViewTool } from "@oh-my-cursor/protocol";
import SettingsDialog from "../components/SettingsDialog.vue";
import { renderMarkdown } from "../markdown";
import { useSessionStore } from "../stores/session";

const store = useSessionStore();
const draft = ref("");
const scroller = ref<HTMLElement | null>(null);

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

async function submit(): Promise<void> {
  const text = draft.value;
  if (await store.send(text)) draft.value = "";
}
</script>

<template>
  <section class="chat">
    <div ref="scroller" class="transcript" aria-live="polite">
      <p v-if="store.view.length === 0" class="empty">在下方输入，开始对话</p>
      <article v-for="item in store.view" :key="item.id" class="item" :class="item.role">
        <div v-if="item.role === 'assistant' && item.text" class="markdown" v-html="renderMarkdown(item.text)" />
        <p v-else-if="item.role !== 'assistant'" class="plain">{{ item.text }}</p>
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
      <form class="composer" @submit.prevent="submit">
        <textarea v-model="draft" rows="2" placeholder="描述你想做的事" @keydown="onKeydown" />
        <div class="actions">
          <button type="button" class="ghost" :disabled="!store.busy" @click="store.stop()">
            <Square :size="15" aria-hidden="true" />
            停止
          </button>
          <button type="submit" class="send" :disabled="store.busy || draft.trim().length === 0">
            <Send :size="15" aria-hidden="true" />
            发送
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
  gap: 8px;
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
