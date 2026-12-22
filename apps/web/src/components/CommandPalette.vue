<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { useRouter } from "vue-router";
import {
  BookOpen,
  Coins,
  Gift,
  GitCompare,
  ListChecks,
  MessageSquare,
  PanelLeft,
  ScrollText,
  Search,
  Settings,
  Sparkles,
  SquarePen,
  Terminal,
} from "lucide-vue-next";
import type { ChatMode } from "@oh-my-cursor/protocol";
import { useQuotasStore } from "../stores/quotas";
import { useSessionStore } from "../stores/session";

const props = defineProps<{
  open: boolean;
  sidebarCollapsed: boolean;
}>();

const emit = defineEmits<{
  close: [];
  "toggle-sidebar": [];
}>();

interface PaletteItem {
  id: string;
  group: "操作" | "模式" | "会话";
  label: string;
  hint?: string;
  icon: "new" | "sidebar" | "quotas" | "claim" | "diff" | "terminal" | "plans" | "logs" | "docs" | "settings" | "mode" | "session";
  run: () => unknown;
}

const router = useRouter();
const store = useSessionStore();
const quotas = useQuotasStore();
const query = ref("");
const activeIndex = ref(0);
const searchInput = ref<HTMLInputElement | null>(null);

const modeItems: Array<{ id: ChatMode; label: string; hint: string }> = [
  { id: "agent", label: "切换到 智能体 模式", hint: "直接读写代码与执行" },
  { id: "plan", label: "切换到 计划 模式", hint: "先输出方案再按此执行" },
  { id: "ask", label: "切换到 提问 模式", hint: "只读解答与代码分析" },
  { id: "review", label: "切换到 审查 模式", hint: "审阅改动与潜在风险" },
  { id: "goal", label: "切换到 目标 模式", hint: "围绕最终结果持续推进" },
  { id: "debug", label: "切换到 调试 模式", hint: "排查报错并定位根因" },
];

function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - then) / 60000));
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

const allItems = computed<PaletteItem[]>(() => {
  const actions: PaletteItem[] = [
    {
      id: "act-new",
      group: "操作",
      label: "新对话",
      hint: "开始空白会话",
      icon: "new",
      run: async () => {
        await store.newChat();
        await router.push("/");
      },
    },
    {
      id: "act-sidebar",
      group: "操作",
      label: props.sidebarCollapsed ? "展开左侧栏" : "折叠左侧栏",
      hint: "Ctrl+B",
      icon: "sidebar",
      run: () => emit("toggle-sidebar"),
    },
    {
      id: "act-quotas",
      group: "操作",
      label: "打开平台额度与积分看板",
      hint: quotas.claimableCount > 0 ? `今日有 ${quotas.claimableCount} 个平台可领` : "ACP 代理与三档分桶",
      icon: "quotas",
      run: () => router.push("/quotas"),
    },
    {
      id: "act-claim-all",
      group: "操作",
      label: "一键领取全部可领积分",
      hint: quotas.autoClaimableCount > 0 ? `顺序领取 ${quotas.autoClaimableCount} 家` : "查看领取状态",
      icon: "claim",
      run: async () => {
        await router.push("/quotas");
        if (quotas.autoClaimableCount > 0) {
          await quotas.claimAll();
        }
      },
    },
    {
      id: "act-diff",
      group: "操作",
      label: "打开 Diff 审阅",
      hint: "暂存、撤销与提交",
      icon: "diff",
      run: () => router.push(store.sessionId ? `/diff/${store.sessionId}` : "/diff"),
    },
    {
      id: "act-terminal",
      group: "操作",
      label: "打开终端",
      hint: "交互式 PTY",
      icon: "terminal",
      run: () => router.push("/terminal"),
    },
    {
      id: "act-plans",
      group: "操作",
      label: "打开计划列表",
      hint: "查看与执行计划",
      icon: "plans",
      run: () => router.push(store.sessionId ? `/plans?sessionId=${store.sessionId}` : "/plans"),
    },
    {
      id: "act-logs",
      group: "操作",
      label: "打开日志",
      hint: "事件流记录",
      icon: "logs",
      run: () => router.push(store.sessionId ? `/logs/${store.sessionId}` : "/logs"),
    },
    {
      id: "act-docs",
      group: "操作",
      label: "打开使用文档与接口说明",
      hint: "3.0.0 操作指南与 curl 示例",
      icon: "docs",
      run: () => router.push("/docs"),
    },
    {
      id: "act-settings",
      group: "操作",
      label: "打开设置",
      hint: "代理、密钥与仓库路径",
      icon: "settings",
      run: () => router.push("/settings"),
    },
  ];

  const modes: PaletteItem[] = modeItems.map((item) => ({
    id: `mode-${item.id}`,
    group: "模式",
    label: item.label,
    hint: item.hint,
    icon: "mode",
    run: async () => {
      store.mode = item.id;
      await router.push("/");
    },
  }));

  const sessions: PaletteItem[] = store.sessions.map((session) => ({
    id: `session-${session.id}`,
    group: "会话",
    label: session.title || "未命名",
    hint: session.status === "running" ? "运行中" : relativeTime(session.updatedAt),
    icon: "session",
    run: async () => {
      await store.openSession(session.id);
      await router.push("/");
    },
  }));

  return [...actions, ...modes, ...sessions];
});

const filtered = computed(() => {
  const needle = query.value.trim().toLowerCase();
  if (!needle) return allItems.value;
  return allItems.value.filter(
    (item) =>
      item.label.toLowerCase().includes(needle) ||
      (item.hint?.toLowerCase().includes(needle) ?? false) ||
      item.group.toLowerCase().includes(needle),
  );
});

watch(
  () => props.open,
  async (isOpen) => {
    if (!isOpen) return;
    query.value = "";
    activeIndex.value = 0;
    await nextTick();
    searchInput.value?.focus();
  },
);

watch(filtered, () => {
  activeIndex.value = 0;
});

async function execute(item: PaletteItem | undefined): Promise<void> {
  if (!item) return;
  emit("close");
  await item.run();
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.preventDefault();
    emit("close");
    return;
  }
  if (event.key === "ArrowDown") {
    event.preventDefault();
    if (filtered.value.length > 0) {
      activeIndex.value = (activeIndex.value + 1) % filtered.value.length;
    }
    return;
  }
  if (event.key === "ArrowUp") {
    event.preventDefault();
    if (filtered.value.length > 0) {
      activeIndex.value = (activeIndex.value - 1 + filtered.value.length) % filtered.value.length;
    }
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    void execute(filtered.value[activeIndex.value]);
  }
}
</script>

<template>
  <div v-if="open" class="palette-backdrop" data-testid="command-palette" @click.self="emit('close')">
    <div class="palette" role="dialog" aria-modal="true" aria-label="命令面板" @keydown="onKeydown">
      <div class="palette-head">
        <Search :size="15" class="palette-search-icon" aria-hidden="true" />
        <input
          ref="searchInput"
          v-model="query"
          type="text"
          class="palette-input"
          placeholder="搜索会话、切换模式或跳转页面…"
          aria-label="命令面板搜索"
          data-testid="palette-input"
        />
        <span class="kbd-hint">ESC</span>
      </div>
      <div class="palette-list" role="listbox">
        <p v-if="filtered.length === 0" class="palette-empty">没有匹配项</p>
        <button
          v-for="(item, idx) in filtered"
          :key="item.id"
          type="button"
          class="palette-row"
          :class="{ active: idx === activeIndex }"
          role="option"
          :aria-selected="idx === activeIndex"
          @mouseenter="activeIndex = idx"
          @click="execute(item)"
        >
          <span class="palette-icon">
            <SquarePen v-if="item.icon === 'new'" :size="14" aria-hidden="true" />
            <PanelLeft v-else-if="item.icon === 'sidebar'" :size="14" aria-hidden="true" />
            <Coins v-else-if="item.icon === 'quotas'" :size="14" aria-hidden="true" />
            <Gift v-else-if="item.icon === 'claim'" :size="14" aria-hidden="true" />
            <GitCompare v-else-if="item.icon === 'diff'" :size="14" aria-hidden="true" />
            <Terminal v-else-if="item.icon === 'terminal'" :size="14" aria-hidden="true" />
            <ListChecks v-else-if="item.icon === 'plans'" :size="14" aria-hidden="true" />
            <ScrollText v-else-if="item.icon === 'logs'" :size="14" aria-hidden="true" />
            <BookOpen v-else-if="item.icon === 'docs'" :size="14" aria-hidden="true" />
            <Settings v-else-if="item.icon === 'settings'" :size="14" aria-hidden="true" />
            <Sparkles v-else-if="item.icon === 'mode'" :size="14" aria-hidden="true" />
            <MessageSquare v-else :size="14" aria-hidden="true" />
          </span>
          <span class="palette-label">{{ item.label }}</span>
          <span v-if="item.hint" class="palette-hint tabular-nums">{{ item.hint }}</span>
          <span class="palette-group">{{ item.group }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.palette-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(0, 0, 0, 0.56);
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: min(14vh, 110px) 20px 24px;
}

.palette {
  width: min(560px, 100%);
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider-strong);
  border-radius: 12px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.58);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.palette-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--bg-divider);
}

.palette-search-icon {
  color: var(--text-muted);
  flex: none;
}

.palette-input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--text);
  font-size: 14px;
}

.palette-input:focus {
  outline: none;
}

.palette-input::placeholder {
  color: var(--text-muted);
}

.palette-list {
  max-height: 360px;
  overflow-y: auto;
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.palette-empty {
  margin: 0;
  padding: 20px 12px;
  text-align: center;
  color: var(--text-muted);
  font-size: 13px;
}

.palette-row {
  width: 100%;
  min-height: 36px;
  padding: 0 10px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  gap: 9px;
  text-align: left;
  font-size: 13px;
}

.palette-row.active {
  background: var(--bg-hover);
  color: var(--text);
}

.palette-icon {
  display: inline-flex;
  color: var(--text-muted);
  flex: none;
}

.palette-row.active .palette-icon {
  color: var(--text);
}

.palette-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.palette-hint {
  color: var(--text-muted);
  font-size: 12px;
  white-space: nowrap;
}

.palette-group {
  color: var(--text-muted);
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.04);
  flex: none;
}
</style>
