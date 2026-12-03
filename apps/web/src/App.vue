<script setup lang="ts">
import { computed, onMounted, onUnmounted } from "vue";
import { useRoute } from "vue-router";
import { ScrollText, Settings, SquarePen } from "lucide-vue-next";
import { useSessionStore } from "./stores/session";

const route = useRoute();
const store = useSessionStore();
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
});

onUnmounted(() => {
  window.clearInterval(timer);
});
</script>

<template>
  <div class="shell">
    <header class="topbar">
      <template v-if="isLogs">
        <router-link class="ghost" to="/">返回对话</router-link>
        <span class="spacer" />
        <span class="brand">日志</span>
      </template>
      <template v-else>
        <button type="button" class="ghost" @click="store.newChat()">
          <SquarePen :size="16" aria-hidden="true" />
          新对话
        </button>
        <span class="title">{{ store.title }}</span>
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
    <div class="view">
      <router-view />
    </div>
  </div>
</template>
