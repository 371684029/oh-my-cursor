<script setup lang="ts">
import { ChevronDown, ChevronRight, FileCode2, FileSearch, FileText, Terminal, Wrench } from "lucide-vue-next";
import { formatUsageBrief, type ChatMode, type ViewItem, type ViewTool } from "@oh-my-cursor/protocol";
import DiffFileList from "../DiffFileList.vue";
import { renderMarkdown } from "../../markdown";

const props = defineProps<{
  item: ViewItem;
  expandedTools: Set<string>;
  planHref: string;
}>();

const emit = defineEmits<{
  (e: "toggleTool", id: string): void;
}>();

function modeLabel(mode: ChatMode | undefined): string {
  if (mode === "plan") return "计划";
  if (mode === "ask") return "提问";
  if (mode === "review") return "审查";
  if (mode === "goal") return "目标";
  if (mode === "debug") return "调试";
  return "";
}

function toolStatusLabel(status: ViewTool["status"]): string {
  if (status === "running") return "执行中…";
  if (status === "error") return "失败";
  return "已完成";
}

function toolSummary(tool: ViewTool): string {
  const args = tool.args;
  if (args && typeof args === "object") {
    const record = args as Record<string, unknown>;
    if (typeof record.path === "string" && record.path) return `${tool.name} · ${record.path}`;
    if (typeof record.command === "string" && record.command) {
      const cmd = record.command.replace(/\s+/g, " ").trim();
      return `${tool.name} · ${cmd.length > 64 ? `${cmd.slice(0, 64)}…` : cmd}`;
    }
    if (typeof record.pattern === "string" && record.pattern) return `${tool.name} · ${record.pattern}`;
  }
  return tool.name;
}

function toolIconKind(tool: ViewTool): "terminal" | "search" | "file" | "wrench" {
  const name = tool.name.toLowerCase();
  if (name.includes("命令") || name.includes("shell") || name.includes("terminal") || name.includes("bash")) return "terminal";
  if (name.includes("搜索") || name.includes("search") || name.includes("grep") || name.includes("glob")) return "search";
  if (name.includes("文件") || name.includes("read") || name.includes("write") || name.includes("edit")) return "file";
  return "wrench";
}

function toolOpen(id: string): boolean {
  return props.expandedTools.has(id);
}

async function onMarkdownClick(event: MouseEvent): Promise<void> {
  const target = event.target as HTMLElement | null;
  const btn = target?.closest<HTMLButtonElement>("[data-copy-code]");
  if (!btn) return;
  const block = btn.closest(".code-block");
  const code = block?.querySelector("pre code")?.textContent ?? "";
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
    btn.textContent = "已复制";
    window.setTimeout(() => {
      btn.textContent = "复制";
    }, 1600);
  } catch {
    btn.textContent = "复制失败";
    window.setTimeout(() => {
      btn.textContent = "复制";
    }, 1600);
  }
}
</script>

<template>
  <article class="item" :class="item.role">
    <template v-if="item.role === 'user'">
      <span v-if="modeLabel(item.mode)" class="mode-meta">{{ modeLabel(item.mode) }}</span>
      <div v-if="item.attachments.length" class="bubbles">
        <template v-for="file in item.attachments" :key="file.id">
          <img v-if="file.kind === 'image'" class="preview" :src="`/api/attachments/${file.id}`" :alt="file.name" />
          <span class="chip">{{ file.name }}</span>
        </template>
      </div>
      <p v-if="item.text" class="plain">{{ item.text }}</p>
    </template>

    <template v-else-if="item.role === 'notice'">
      <p class="notice-line" data-testid="session-notice">{{ item.text }}</p>
    </template>

    <template v-else-if="item.role === 'assistant'">
      <div v-if="item.tools.length" class="tool-timeline" aria-label="工具执行步骤">
        <div v-for="tool in item.tools" :key="tool.id" class="tool-step" :class="tool.status">
          <button
            type="button"
            class="tool-head"
            :aria-expanded="toolOpen(tool.id)"
            data-testid="tool-step"
            @click="emit('toggleTool', tool.id)"
          >
            <ChevronDown v-if="toolOpen(tool.id)" :size="13" class="tool-chev" aria-hidden="true" />
            <ChevronRight v-else :size="13" class="tool-chev" aria-hidden="true" />
            <Terminal v-if="toolIconKind(tool) === 'terminal'" :size="13" class="tool-ico" aria-hidden="true" />
            <FileSearch v-else-if="toolIconKind(tool) === 'search'" :size="13" class="tool-ico" aria-hidden="true" />
            <FileCode2 v-else-if="toolIconKind(tool) === 'file'" :size="13" class="tool-ico" aria-hidden="true" />
            <Wrench v-else :size="13" class="tool-ico" aria-hidden="true" />
            <span class="tool-summary" :class="{ shimmer: tool.status === 'running' }">{{ toolSummary(tool) }}</span>
            <span class="tool-state" :class="tool.status">{{ toolStatusLabel(tool.status) }}</span>
          </button>
          <div v-if="toolOpen(tool.id)" class="tool-detail">
            <pre class="tool-body">{{ JSON.stringify(tool.args, null, 2) }}</pre>
            <pre v-if="tool.output" class="tool-body tool-out">{{ tool.output }}</pre>
          </div>
        </div>
      </div>

      <div
        v-if="item.text"
        class="markdown"
        @click="onMarkdownClick"
        v-html="renderMarkdown(item.text)"
      />
      <router-link v-if="planHref" class="ghost plan-open" :to="planHref">
        <FileText :size="14" aria-hidden="true" />
        查看计划 →
      </router-link>
      <DiffFileList v-if="item.files.length" :files="item.files" :show-empty="false" compact />
      <p v-if="item.usageTurn" class="usage tabular-nums">本轮 {{ formatUsageBrief(item.usageTurn) }}</p>
    </template>

    <template v-else>
      <p v-if="item.text" class="plain">{{ item.text }}</p>
    </template>
  </article>
</template>

<style scoped>
.item {
  width: min(780px, 100%);
  margin: 0 auto 22px;
  word-break: break-word;
}

.item.user {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.item.user .plain {
  max-width: 82%;
  background: var(--bg-surface);
  border: 1px solid var(--bg-divider);
  border-radius: 10px;
  padding: 10px 14px;
  font-size: 14px;
  line-height: 1.6;
}

.mode-meta {
  color: var(--text-muted);
  font-size: 11.5px;
}

.item.assistant {
  font-size: 14.5px;
  line-height: 1.72;
}

.item.error .plain {
  color: var(--red);
  background: rgba(248, 113, 113, 0.08);
  border: 1px solid rgba(248, 113, 113, 0.24);
  border-radius: 8px;
  padding: 10px 13px;
}

.plain {
  margin: 0;
  white-space: pre-wrap;
}

.tool-timeline {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-bottom: 12px;
}

.tool-step {
  border-radius: 7px;
  overflow: hidden;
}

.tool-head {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12.5px;
  text-align: left;
  transition: background-color 110ms ease, color 110ms ease;
}

.tool-head:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.tool-chev,
.tool-ico {
  color: var(--text-muted);
  flex: none;
}

.tool-summary {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: 12px;
}

.tool-summary.shimmer {
  background: linear-gradient(90deg, var(--text-secondary) 0%, #ffffff 50%, var(--text-secondary) 100%);
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: shimmer-move 1.8s linear infinite;
}

@keyframes shimmer-move {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

.tool-state {
  flex: none;
  font-size: 11.5px;
  color: var(--text-muted);
}

.tool-state.running {
  color: var(--amber);
}

.tool-state.error {
  color: var(--red);
}

.tool-detail {
  margin: 2px 0 6px 20px;
  padding: 8px 10px;
  border-left: 1px solid var(--bg-divider-strong);
  background: rgba(255, 255, 255, 0.02);
  border-radius: 0 6px 6px 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.tool-body {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 11.5px;
  line-height: 1.5;
  overflow: auto;
  max-height: 180px;
  color: var(--text-secondary);
}

.tool-out {
  padding-top: 6px;
  border-top: 1px solid var(--bg-divider);
  color: var(--text);
}

.usage {
  color: var(--text-muted);
  font-size: 12px;
  margin: 8px 0 0;
}

.plan-open {
  margin-top: 10px;
}

.notice-line {
  margin: 0;
  color: var(--text-muted);
  font-size: 12.5px;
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

.preview {
  display: block;
  max-width: min(240px, 100%);
  max-height: 160px;
  border-radius: 8px;
  border: 1px solid var(--bg-divider);
}

.bubbles {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}
</style>
