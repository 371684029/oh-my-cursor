<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useRoute } from "vue-router";
import { GitCompare, ListChecks, ScrollText, Settings, SquarePen, Terminal } from "lucide-vue-next";
import SessionSidebar from "./components/SessionSidebar.vue";
import { useSessionStore } from "./stores/session";

const route = useRoute();
const store = useSessionStore();
const drawer = ref(false);
const titleEditing = ref(false);
const titleDraft = ref("");
const titleInput = ref<HTMLInputElement | null>(null);
const isLogs = computed(() => route.path.startsWith("/logs"));
const isDiff = computed(() => route.path.startsWith("/diff"));
const isGrok = computed(() => route.path.startsWith("/grok-config"));
const isPlans = computed(() => route.path.startsWith("/plans"));
const isTerminal = computed(() => route.path.startsWith("/terminal"));
const pageTitle = computed(() => {
  if (isGrok.value) return "grok 配置";
  if (isLogs.value) return "日志";
  if (isDiff.value) return "Diff";
  if (isPlans.value) return "计划";
  if (isTerminal.value) return "终端";
  return "";
});
const statusTitle = computed(() => {
  const count = store.health?.keyCount ?? 0;
  if (store.connection === "已连接" && count > 1) return `已配置 ${count} 个密钥`;
  return store.health?.message ?? "";
});
let timer = 0;

onMounted(() => {
  void store.refresh();
  void store.restore();
  timer = window.setInterval(() => void store.refresh(), 4000);
  window.addEventListener("keydown", onSearchKey);
});

onUnmounted(() => {
  window.clearInterval(timer);
  window.removeEventListener("keydown", onSearchKey);
});

function onSearchKey(event: KeyboardEvent): void {
  if (event.key !== "k" || !(event.metaKey || event.ctrlKey)) return;
  event.preventDefault();
  drawer.value = true;
  window.setTimeout(() => {
    document.querySelector<HTMLInputElement>("[data-testid=session-search]")?.focus();
  }, 0);
}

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
  <div class="shell">
    <header class="topbar">
      <template v-if="pageTitle">
        <span class="top-brand only-narrow">
          <img class="mark" src="/icon.svg" alt="" width="22" height="22" />
          <span class="product">oh-my-cursor</span>
        </span>
        <span class="brand">{{ pageTitle }}</span>
        <span class="spacer" />
        <div class="top-actions">
          <button v-if="isLogs" type="button" class="ghost only-narrow" data-testid="open-sessions" @click="drawer = true">
            会话
          </button>
          <router-link class="ghost" to="/">返回对话</router-link>
        </div>
      </template>
      <template v-else>
        <span class="top-brand only-narrow">
          <img class="mark" src="/icon.svg" alt="" width="22" height="22" />
          <span class="product">oh-my-cursor</span>
        </span>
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
          {{ store.title }}
        </button>
        <div class="top-actions">
          <button type="button" class="ghost" data-testid="new-chat" @click="store.newChat()">
            <SquarePen :size="16" aria-hidden="true" />
            新对话
          </button>
          <button type="button" class="ghost only-narrow" data-testid="open-sessions" @click="drawer = true">
            会话
          </button>
          <a
            class="ghost logs-link"
            :href="store.sessionId ? `/logs/${store.sessionId}` : '/logs'"
            target="_blank"
            rel="noopener noreferrer"
          >
            <ScrollText :size="16" aria-hidden="true" />
            日志
          </a>
          <a
            class="ghost logs-link"
            :href="store.sessionId ? `/diff/${store.sessionId}` : '/diff'"
            target="_blank"
            rel="noopener noreferrer"
          >
            <GitCompare :size="16" aria-hidden="true" />
            Diff
          </a>
          <a
            class="ghost logs-link"
            :href="store.sessionId ? `/plans?sessionId=${store.sessionId}` : '/plans'"
            target="_blank"
            rel="noopener noreferrer"
          >
            <ListChecks :size="16" aria-hidden="true" />
            计划
          </a>
          <a class="ghost logs-link" href="/terminal" target="_blank" rel="noopener noreferrer">
            <Terminal :size="16" aria-hidden="true" />
            终端
          </a>
          <button type="button" class="ghost" @click="store.settingsOpen = true">
            <Settings :size="16" aria-hidden="true" />
            设置
          </button>
          <span class="status" :title="statusTitle">
            <i class="dot" :class="{ live: store.connection === '已连接' }" />
            {{ store.connection }}
          </span>
        </div>
      </template>
    </header>
    <div class="body">
      <SessionSidebar :open="drawer" @close="drawer = false" />
      <div class="view">
        <router-view />
      </div>
    </div>
  </div>
</template>
