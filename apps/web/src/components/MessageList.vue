<script setup lang="ts">
import type { ChatBlock } from "@oh-my-cursor/protocol";
import { nextTick, ref, watch } from "vue";
import { renderMarkdown } from "../markdown";

const props = defineProps<{
  blocks: ChatBlock[];
  running: boolean;
  markdown: boolean;
}>();

const scroller = ref<HTMLElement | null>(null);

watch(
  () => [props.blocks, props.running],
  async () => {
    await nextTick();
    const node = scroller.value;
    if (node) node.scrollTop = node.scrollHeight;
  },
  { deep: true },
);

function toolLabel(status: "running" | "finished" | "error") {
  if (status === "running") return "正在执行";
  if (status === "error") return "失败";
  return "已完成";
}

function fileLabel(op: "create" | "modify" | "delete") {
  if (op === "create") return "已新建";
  if (op === "delete") return "已删除";
  return "已修改";
}
</script>

<template>
  <main ref="scroller" class="messages">
    <div class="messages-inner">
      <p v-if="blocks.length === 0" class="empty" data-testid="empty-state">在下方输入，开始对话</p>
      <template v-for="(block, index) in blocks" :key="index">
        <div v-if="block.kind === 'user'" class="user-row">
          <div class="user-bubble" data-testid="user-message">{{ block.text }}</div>
        </div>
        <div
          v-else-if="block.kind === 'assistant'"
          class="assistant"
          data-testid="assistant-message"
        >
          <div v-if="markdown" class="markdown" v-html="renderMarkdown(block.text)" />
          <div v-else class="plain-text">{{ block.text }}</div>
        </div>
        <article v-else-if="block.kind === 'tool'" class="card" data-testid="tool-card">
          <div class="card-title">
            <strong>{{ toolLabel(block.status) }}</strong>
            <span class="card-name">{{ block.name }}</span>
          </div>
          <pre v-if="block.output" class="tool-output">{{ block.output }}</pre>
        </article>
        <div v-else-if="block.kind === 'file'" class="file-line" data-testid="file-change">
          <span class="file-op">{{ fileLabel(block.op) }}</span>
          <span class="file-path">{{ block.path }}</span>
        </div>
        <div v-else class="error-line" data-testid="error-line">{{ block.text }}</div>
      </template>
      <p v-if="running" class="generating">正在生成</p>
    </div>
  </main>
</template>
