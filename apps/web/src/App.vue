<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { useRoute } from "vue-router";
import { ScrollText, Settings, SquarePen } from "lucide-vue-next";
import SessionSidebar from "./components/SessionSidebar.vue";
import { useSessionStore } from "./stores/session";

const route = useRoute();
const store = useSessionStore();
const drawer = ref(false);
const isLogs = computed(() => route.path.startsWith("/logs"));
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
</script>

<template>
  <div class="shell">
    <header class="topbar">
      <template v-if="isLogs">
        <router-link class="ghost" to="/">返回对话</router-link>
        <button type="button" class="ghost only-narrow" data-testid="open-sessions" @click="drawer = true">
          会话
        </button>
        <span class="spacer" />
        <span class="brand">日志</span>
      </template>
      <template v-else>
        <button type="button" class="ghost" data-testid="new-chat" @click="store.newChat()">
          <SquarePen :size="16" aria-hidden="true" />
          新对话
        </button>
        <button type="button" class="ghost only-narrow" data-testid="open-sessions" @click="drawer = true">
          会话
        </button>
        <span class="title">{{ store.title }}</span>
        <button type="button" class="ghost" @click="store.copyTranscript()">复制对话</button>
        <button type="button" class="ghost" @click="store.exportSessionJson()">导出 JSON</button>
        <router-link class="ghost" to="/logs">
          <ScrollText :size="16" aria-hidden="true" />
          日志
        </router-link>
        <button type="button" class="ghost" @click="store.settingsOpen = true">
          <Settings :size="16" aria-hidden="true" />
          设置
        </button>
        <span class="status" :title="statusTitle">
          <i class="dot" :class="{ live: store.connection === '已连接' }" />
          {{ store.connection }}
        </span>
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
