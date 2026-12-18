<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { Activity, ArrowLeft, Coins, GitCompare, ListChecks, PanelLeft, ScrollText, Search, Terminal } from "lucide-vue-next";
import CommandPalette from "./components/CommandPalette.vue";
import SessionSidebar from "./components/SessionSidebar.vue";
import { shouldSendNotice } from "@oh-my-cursor/protocol";
import { listPlans } from "./api";
import { markSystemNotifyAsked, publishSystemNotice } from "./completionNotice";
import { statusBadge } from "./statusCount";
import { useQuotasStore } from "./stores/quotas";
import { useSessionStore } from "./stores/session";
import { useTerminalStore } from "./stores/terminals";

const SIDEBAR_COLLAPSE_KEY = "oh-my-cursor-sidebar-collapsed";

const route = useRoute();
const router = useRouter();
const store = useSessionStore();
const quotas = useQuotasStore();
const terminals = useTerminalStore();
const draftCount = ref(0);
const statusOpen = ref(false);
const statusWrap = ref<HTMLElement | null>(null);
const drawer = ref(false);
const sidebarCollapsed = ref(localStorage.getItem(SIDEBAR_COLLAPSE_KEY) === "1");
const paletteOpen = ref(false);
const titleEditing = ref(false);
const titleDraft = ref("");
const titleInput = ref<HTMLInputElement | null>(null);

const isLogs = computed(() => route.path.startsWith("/logs"));
const isDiff = computed(() => route.path.startsWith("/diff"));
const isGrok = computed(() => route.path.startsWith("/grok-config"));
const isPlans = computed(() => route.path.startsWith("/plans"));
const isQuotas = computed(() => route.path.startsWith("/quotas"));
const isTerminal = computed(() => route.path.startsWith("/terminal"));
const isSettings = computed(() => route.path.startsWith("/settings"));
const runningCount = computed(() => store.health?.runningSessionIds.length ?? 0);
const statusLabel = computed(() =>
  statusBadge({
    running: runningCount.value,
    terminals: terminals.busyCount,
    drafts: draftCount.value,
  }),
);

const pageTitle = computed(() => {
  if (isGrok.value) return "grok 配置";
  if (isLogs.value) return "日志";
  if (isDiff.value) return "Diff";
  if (isPlans.value) return "计划";
  if (isQuotas.value) return "额度";
  if (isTerminal.value) return "终端";
  if (isSettings.value) return "设置";
  return "";
});

let timer = 0;

function toggleSidebar(): void {
  sidebarCollapsed.value = !sidebarCollapsed.value;
  localStorage.setItem(SIDEBAR_COLLAPSE_KEY, sidebarCollapsed.value ? "1" : "0");
}

function onFocus(): void {
  void store.refreshHealth();
  void store.loadSessions();
  void refreshDrafts();
  void quotas.load();
}

async function refreshDrafts(): Promise<void> {
  try {
    const plans = await listPlans();
    draftCount.value = plans.filter((plan) => plan.status === "draft").length;
  } catch {
    // 列表失败时保留上一次的数字。
  }
}

function onDocPointer(event: MouseEvent): void {
  if (!statusWrap.value?.contains(event.target as Node)) statusOpen.value = false;
}

function onGlobalKey(event: KeyboardEvent): void {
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

onMounted(() => {
  store.bindNoticeOpen((sessionId) => {
    void store.openSession(sessionId).then(() => {
      store.dismissCompletion();
      if (route.path !== "/") void router.push("/");
    });
  });
  void store.loadNotify();
  void store.refresh();
  void store.restore();
  void quotas.load();
  void refreshDrafts();
  timer = window.setInterval(() => {
    void store.refreshHealth();
    void refreshDrafts();
  }, 4000);
  window.addEventListener("keydown", onGlobalKey);
  window.addEventListener("focus", onFocus);
  document.addEventListener("pointerdown", onDocPointer);
});

onUnmounted(() => {
  window.clearInterval(timer);
  window.removeEventListener("keydown", onGlobalKey);
  window.removeEventListener("focus", onFocus);
  document.removeEventListener("pointerdown", onDocPointer);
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

async function askSystemNotify(): Promise<void> {
  const notice = store.completion;
  if (!notice || typeof Notification === "undefined") return;
  markSystemNotifyAsked();
  notice.offerSystem = false;
  let result = Notification.permission;
  if (result === "default") {
    try {
      result = await Notification.requestPermission();
    } catch {
      result = "denied";
    }
  }
  const allowed = shouldSendNotice(store.notifyLevel, {
    stopped: false,
    failed: notice.tone === "error",
    exitCode: notice.tone === "error" ? 1 : 0,
  });
  if (result === "granted" && notice.away && allowed) {
    publishSystemNotice(
      {
        sessionId: notice.sessionId,
        title: notice.title,
        body: notice.body,
        tag: notice.sessionId,
        requireInteraction: notice.tone === "error",
      },
      (sessionId) => {
        void store.openSession(sessionId).then(() => {
          store.dismissCompletion();
          if (route.path !== "/") void router.push("/");
        });
      },
    );
  }
}

async function openCompletion(): Promise<void> {
  const notice = store.completion;
  if (!notice) return;
  try {
    await store.openSession(notice.sessionId);
  } catch {
    return;
  }
  store.dismissCompletion();
  if (route.path !== "/") await router.push("/");
}
</script>

<template>
  <div class="shell">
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
            <router-link class="ghost" :class="{ 'nav-active': isQuotas }" to="/quotas" data-testid="nav-quotas">
              <Coins :size="14" aria-hidden="true" />
              额度
            </router-link>
            <router-link
              class="ghost"
              :class="{ 'nav-active': isDiff }"
              :to="store.sessionId ? `/diff/${store.sessionId}` : '/diff'"
            >
              <GitCompare :size="14" aria-hidden="true" />
              Diff
            </router-link>
            <router-link
              class="ghost"
              :class="{ 'nav-active': isPlans }"
              :to="store.sessionId ? `/plans?sessionId=${store.sessionId}` : '/plans'"
            >
              <ListChecks :size="14" aria-hidden="true" />
              计划
            </router-link>
            <router-link class="ghost" :class="{ 'nav-active': isTerminal }" to="/terminal">
              <Terminal :size="14" aria-hidden="true" />
              终端
            </router-link>
            <router-link
              class="ghost"
              :class="{ 'nav-active': isLogs }"
              :to="store.sessionId ? `/logs/${store.sessionId}` : '/logs'"
            >
              <ScrollText :size="14" aria-hidden="true" />
              日志
            </router-link>
            <div v-if="statusLabel" ref="statusWrap" class="status-wrap">
              <button
                type="button"
                class="ghost status-btn"
                title="待办"
                aria-label="待办"
                data-testid="status-count"
                @click="statusOpen = !statusOpen"
              >
                <Activity :size="14" aria-hidden="true" />
                <span class="status-badge tabular-nums">{{ statusLabel }}</span>
              </button>
              <div v-if="statusOpen" class="status-menu" role="menu" data-testid="status-menu">
                <router-link to="/" data-testid="status-running" @click="statusOpen = false">
                  对话正在跑 {{ runningCount }}
                </router-link>
                <router-link to="/terminal" data-testid="status-terminals" @click="statusOpen = false">
                  终端正在跑 {{ terminals.busyCount }}
                </router-link>
                <router-link to="/plans" data-testid="status-drafts" @click="statusOpen = false">
                  计划待处理 {{ draftCount }}
                </router-link>
              </div>
            </div>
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
        <div
          v-if="store.completion"
          class="completion-banner"
          :class="store.completion.tone"
          role="status"
          data-testid="completion-banner"
        >
          <button type="button" class="completion-open" data-testid="completion-open" @click="openCompletion()">
            <strong>{{ store.completion.title }}</strong>
            <span>{{ store.completion.body }}</span>
          </button>
          <button
            v-if="store.completion.offerSystem"
            type="button"
            class="ghost"
            data-testid="completion-system"
            @click="askSystemNotify()"
          >
            也发系统通知
          </button>
          <button type="button" class="ghost" data-testid="completion-dismiss" @click="store.dismissCompletion()">
            关闭
          </button>
        </div>
        <router-view v-slot="{ Component }">
          <keep-alive include="TerminalView">
            <component :is="Component" />
          </keep-alive>
        </router-view>
      </div>
    </div>

    <CommandPalette
      :open="paletteOpen"
      :sidebar-collapsed="sidebarCollapsed"
      @close="paletteOpen = false"
      @toggle-sidebar="toggleSidebar()"
    />
  </div>
</template>
