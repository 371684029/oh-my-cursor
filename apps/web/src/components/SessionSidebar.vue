<script setup lang="ts">
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useSessionStore } from "../stores/session";

defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const store = useSessionStore();
const route = useRoute();
const router = useRouter();
const query = ref("");
const notice = ref("");

const repoName = computed(() => {
  const root = store.config?.workspaceRoot ?? "";
  const name = root.split(/[/\\]/).filter(Boolean).at(-1);
  return name || "未选择仓库";
});

const visible = computed(() => {
  const needle = query.value.trim().toLowerCase();
  if (!needle) return store.sessions;
  return store.sessions.filter((session) => (session.title || "未命名").toLowerCase().includes(needle));
});

function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - then) / 60000));
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes}分钟`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}小时`;
  return `${Math.floor(hours / 24)}天`;
}

async function choose(id: string): Promise<void> {
  notice.value = "";
  const blocked = await store.openSession(id);
  if (blocked) {
    notice.value = blocked;
    return;
  }
  if (route.path !== "/") await router.push("/");
  emit("close");
}

async function remove(id: string, event: Event): Promise<void> {
  event.stopPropagation();
  notice.value = "";
  try {
    await store.removeSession(id);
  } catch (caught) {
    notice.value = caught instanceof Error ? caught.message : "删除失败";
  }
}
</script>

<template>
  <div v-if="open" class="backdrop" data-testid="sidebar-backdrop" @click="emit('close')" />
  <aside class="sidebar" :class="{ open }" data-testid="session-sidebar">
    <p class="repo" data-testid="repo-name">{{ repoName }}</p>
    <input v-model="query" class="search" type="search" placeholder="搜索" data-testid="session-search" />
    <p v-if="notice" class="notice">{{ notice }}</p>
    <p v-if="store.sessions.length === 0" class="empty" data-testid="session-empty">还没有对话</p>
    <p v-else-if="visible.length === 0" class="empty">没有匹配的对话</p>
    <button
      v-for="session in visible"
      :key="session.id"
      type="button"
      class="row"
      :class="{ active: session.id === store.sessionId }"
      data-testid="session-row"
      @click="choose(session.id)"
    >
      <span class="name">{{ session.title || "未命名" }}</span>
      <span v-if="session.status === 'running'" class="when">进行中</span>
      <span v-else class="when">{{ relativeTime(session.updatedAt) }}</span>
      <span class="remove" title="删除" @click="remove(session.id, $event)">×</span>
    </button>
  </aside>
</template>
