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
    <form class="composer" @submit.prevent="submit">
      <textarea v-model="draft" rows="2" placeholder="描述你想做的事" @keydown="onKeydown" />
      <div class="actions">
        <button type="submit" class="send" :disabled="store.busy || draft.trim().length === 0">
          <Send :size="15" aria-hidden="true" />
          发送
        </button>
        <button type="button" class="ghost" :disabled="!store.busy" @click="store.stop()">
          <Square :size="15" aria-hidden="true" />
          停止
        </button>
      </div>
    </form>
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
  padding: 24px 16px 12px;
}

.empty {
  margin: 18vh auto 0;
  text-align: center;
  color: var(--text-muted);
}

.item {
  max-width: 760px;
  margin: 0 auto 14px;
  word-break: break-word;
}

.item.user {
  width: fit-content;
  margin-left: auto;
  margin-right: max(16px, calc(50% - 380px));
  background: var(--bg-sidebar);
  border-radius: 8px;
  padding: 8px 10px;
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
  margin-top: 8px;
  padding: 8px 10px;
  background: var(--bg-sidebar);
  border: 1px solid var(--bg-divider);
  border-radius: 8px;
}

.tool-title {
  color: var(--text);
}

.tool-sub,
.file {
  color: var(--text-secondary);
}

.composer {
  flex: none;
  display: flex;
  gap: 8px;
  align-items: flex-end;
  padding: 12px;
  border-top: 1px solid var(--bg-divider);
}

textarea {
  flex: 1;
  resize: none;
  min-height: 52px;
  max-height: 160px;
  background: var(--bg-sidebar);
  border: 1px solid var(--bg-divider);
  border-radius: 8px;
  padding: 8px 10px;
}

textarea:focus {
  outline: 1px solid var(--accent);
  border-color: var(--accent);
}

.actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

@media (max-width: 720px) {
  .item.user {
    margin-right: 0;
  }
}
</style>
