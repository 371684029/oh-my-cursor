<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ArrowLeft, Coins, GitCompare, ListChecks, PanelLeft, ScrollText, Search, Terminal, X } from "lucide-vue-next";
import AppContextMenu from "./components/AppContextMenu.vue";
import CommandPalette from "./components/CommandPalette.vue";
import SessionSidebar from "./components/SessionSidebar.vue";
import { buildNavMenuItems, showContextMenu } from "./composables/useContextMenu";
import { clearPendingFocusNotice, pendingFocusNotice, startShellSocket } from "./composables/useShellSocket";
import { useQuotasStore } from "./stores/quotas";
import { useSessionStore } from "./stores/session";

const SIDEBAR_COLLAPSE_KEY = "oh-my-cursor-sidebar-collapsed";

const route = useRoute();
const router = useRouter();
const store = useSessionStore();
const quotas = useQuotasStore();
const drawer = ref(false);
const sidebarCollapsed = ref(localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === "1");
const paletteOpen = ref(false);
const titleEditing = ref(false);
const titleDraft = ref("");
const titleInput = ref<HTMLInputElement | null>(null);

const isPublicShare = computed(() => route.path.startsWith("/s/"));
const isPinned = computed(() => route.query.pin === "1");
const isLogs = computed(() => route.path.startsWith("/logs"));
const isDiff = computed(() => route.path.startsWith("/diff"));
const isGrok = computed(() => route.path.startsWith("/grok-config"));
const isPlans = computed(() => route.path.startsWith("/plans"));
const isQuotas = computed(() => route.path.startsWith("/quotas"));
const isTerminal = computed(() => route.path.startsWith("/terminal"));
const isDocs = computed(() => route.path.startsWith("/docs"));
const isSettings = computed(() => route.path.startsWith("/settings"));
const isRun = computed(() => route.path.startsWith("/runs/"));

const pageTitle = computed(() => {
  if (isGrok.value) return "grok 配置";
  if (isLogs.value) return "日志";
  if (isDiff.value) return "Diff";
  if (isPlans.value) return "计划";
  if (isQuotas.value) return "额度";
  if (isTerminal.value) return "终端";
  if (isDocs.value) return "使用文档";
  if (isSettings.value) return "设置";
  if (isRun.value) return "任务结论";
  return "";
});

const diffPath = computed(() => (store.sessionId ? `/diff/${store.sessionId}` : "/diff"));
const plansPath = computed(() => (store.sessionId ? `/plans?sessionId=${store.sessionId}` : "/plans"));
const logsPath = computed(() => (store.sessionId ? `/logs/${store.sessionId}` : "/logs"));

let timer = 0;
let stopShellSocket: (() => void) | null = null;

function toggleSidebar(): void {
  sidebarCollapsed.value = !sidebarCollapsed.value;
  localStorage.setItem(SIDEBAR_COLLAPSE_KEY, sidebarCollapsed.value ? "1" : "0");
}

function onFocus(): void {
  if (isPublicShare.value) return;
  void store.refreshHealth();
  void store.loadSessions();
  void quotas.load();
}

function onGlobalKey(event: KeyboardEvent): void {
  if (isPublicShare.value) return;
  if (!(event.metaKey || event.ctrlKey)) return;
  const key = event.key.toLowerCase();
  if (key === "k") {
    event.preventDefault();
    paletteOpen.value = !paletteOpen.value;
    return;
  }
  if (key === "b") {
    event.preventDefault();
    toggleSidebar();
  }
}

async function jumpToFocusedSession(): Promise<void> {
  const target = pendingFocusNotice.value;
  if (!target) return;
  clearPendingFocusNotice();
  await router.push(`/sessions/${target.sessionId}`);
}

onMounted(() => {
  if (isPublicShare.value) return;
  void store.refresh();
  if (!route.params.id) void store.restore();
  void quotas.load();
  stopShellSocket = startShellSocket({
    onSessionCreated: () => void store.loadSessions(),
    onSessionFocus: (sessionId) => {
      void router.push(`/sessions/${sessionId}`);
    },
    getSessionTitle: (sessionId) => store.sessions.find((item) => item.id === sessionId)?.title ?? "",
    isPinned: () => isPinned.value,
  });
  timer = window.setInterval(() => void store.refreshHealth(), 4000);
  window.addEventListener("keydown", onGlobalKey);
  window.addEventListener("focus", onFocus);
});

onUnmounted(() => {
  stopShellSocket?.();
  stopShellSocket = null;
  window.clearInterval(timer);
  window.removeEventListener("keydown", onGlobalKey);
  window.removeEventListener("focus", onFocus);
});

function startTitleEdit(): void {
  if (!store.sessionId) return;
  titleDraft.value = store.title;
  titleEditing.value = true;
  window.setTimeout(() => titleInput.value?.select(), 0);
}

async function commitTitleEdit(): Promise<void> {
  if (!titleEditing.value) return;
  titleEditing.value = false;
  const next = titleDraft.value.trim();
  if (!next || next === store.title) return;
  try {
    await store.renameTitle(next);
  } catch {
    titleDraft.value = store.title;
  }
}

function onTitleKeydown(event: KeyboardEvent): void {
  if (event.key === "Enter") {
    event.preventDefault();
    void commitTitleEdit();
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    titleEditing.value = false;
    titleDraft.value = store.title;
  }
}
</script>

<template>
  <router-view v-if="isPublicShare" />
  <div v-else class="shell">
    <div class="body">
      <SessionSidebar
        :open="drawer"
        :collapsed="sidebarCollapsed"
        @close="drawer = false"
        @toggle-collapse="toggleSidebar()"
        @open-palette="paletteOpen = true"
      />
      <div class="view">
        <header class="topbar">
          <button
            v-if="sidebarCollapsed"
            type="button"
            class="icon-btn"
            title="展开侧栏 (Ctrl+B)"
            aria-label="展开侧栏"
            data-testid="expand-sidebar"
            @click="toggleSidebar()"
          >
            <PanelLeft :size="16" aria-hidden="true" />
          </button>

          <button type="button" class="ghost only-narrow" data-testid="open-sessions" @click="drawer = true">
            会话
          </button>

          <template v-if="pageTitle">
            <router-link class="ghost" to="/">
              <ArrowLeft :size="14" aria-hidden="true" />
              对话
            </router-link>
            <span class="brand">{{ pageTitle }}</span>
            <span class="spacer" />
          </template>
          <template v-else>
            <input
              v-if="titleEditing"
              ref="titleInput"
              v-model="titleDraft"
              class="title-input"
              type="text"
              maxlength="80"
              data-testid="session-title-input"
              aria-label="会话标题"
              @blur="commitTitleEdit()"
              @keydown="onTitleKeydown"
            />
            <button
              v-else
              type="button"
              class="title"
              data-testid="session-title"
              :disabled="!store.sessionId"
              :title="store.sessionId ? '点击重命名' : ''"
              @click="startTitleEdit()"
            >
              {{ store.sessionId ? store.title : "新对话" }}
            </button>
          </template>

          <nav class="top-actions" aria-label="主导航">
            <router-link
              class="ghost"
              :class="{ 'nav-active': isQuotas }"
              to="/quotas"
              data-testid="nav-quotas"
              @contextmenu="showContextMenu($event, buildNavMenuItems('额度', '/quotas'))"
            >
              <Coins :size="14" aria-hidden="true" />
              额度
            </router-link>
            <router-link
              class="ghost"
              :class="{ 'nav-active': isDiff }"
              :to="diffPath"
              data-testid="nav-diff"
              @contextmenu="showContextMenu($event, buildNavMenuItems('Diff', diffPath))"
            >
              <GitCompare :size="14" aria-hidden="true" />
              Diff
            </router-link>
            <router-link
              class="ghost"
              :class="{ 'nav-active': isPlans }"
              :to="plansPath"
              data-testid="nav-plans"
              @contextmenu="showContextMenu($event, buildNavMenuItems('计划', plansPath))"
            >
              <ListChecks :size="14" aria-hidden="true" />
              计划
            </router-link>
            <router-link
              class="ghost"
              :class="{ 'nav-active': isTerminal }"
              to="/terminal"
              data-testid="nav-terminal"
              @contextmenu="showContextMenu($event, buildNavMenuItems('终端', '/terminal'))"
            >
              <Terminal :size="14" aria-hidden="true" />
              终端
            </router-link>
            <router-link
              class="ghost"
              :class="{ 'nav-active': isLogs }"
              :to="logsPath"
              data-testid="nav-logs"
              @contextmenu="showContextMenu($event, buildNavMenuItems('日志', logsPath))"
            >
              <ScrollText :size="14" aria-hidden="true" />
              日志
            </router-link>
            <button
              type="button"
              class="ghost"
              title="命令面板 (Ctrl+K)"
              data-testid="open-palette"
              @click="paletteOpen = true"
            >
              <Search :size="14" aria-hidden="true" />
              <span class="kbd-hint">⌘K</span>
            </button>
          </nav>
        </header>

        <div v-if="pendingFocusNotice" class="focus-banner" data-testid="focus-banner">
          <span>上游请求切换至会话「{{ pendingFocusNotice.title }}」</span>
          <button type="button" class="focus-jump" @click="jumpToFocusedSession">立即跳转</button>
          <button type="button" class="focus-dismiss" aria-label="关闭提示" @click="clearPendingFocusNotice()">
            <X :size="13" aria-hidden="true" />
          </button>
        </div>

        <router-view />
      </div>
    </div>

    <CommandPalette
      :open="paletteOpen"
      :sidebar-collapsed="sidebarCollapsed"
      @close="paletteOpen = false"
      @toggle-sidebar="toggleSidebar()"
    />
    <AppContextMenu />
  </div>
</template>

<style scoped>
.focus-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 18px;
  border-bottom: 1px solid var(--bg-divider);
  background: rgba(94, 162, 255, 0.08);
  color: var(--text-secondary);
  font-size: 12.5px;
}

.focus-jump {
  margin-left: auto;
  border: 1px solid var(--bg-divider-strong);
  border-radius: 6px;
  background: var(--bg-elevated);
  color: var(--text);
  font-size: 12px;
  padding: 3px 10px;
  cursor: pointer;
}

.focus-jump:hover {
  background: var(--bg-hover);
}

.focus-dismiss {
  border: 0;
  background: transparent;
  color: var(--text-muted);
  display: inline-flex;
  padding: 2px;
  cursor: pointer;
}
</style>
