<script setup lang="ts">
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ApiError } from "../api";
import { useSessionStore } from "../stores/session";

defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const store = useSessionStore();
const route = useRoute();
const router = useRouter();
const query = ref("");
const notice = ref("");
const editingId = ref<string | null>(null);
const editDraft = ref("");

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

function startRename(id: string, current: string, event: Event): void {
  event.stopPropagation();
  editingId.value = id;
  editDraft.value = current || "未命名";
}

async function commitRename(id: string): Promise<void> {
  if (editingId.value !== id) return;
  editingId.value = null;
  const next = editDraft.value.trim();
  if (!next) return;
  notice.value = "";
  try {
    await store.renameSession(id, next);
  } catch (caught) {
    notice.value = caught instanceof ApiError ? caught.message : "重命名失败";
  }
}

function cancelRename(): void {
  editingId.value = null;
}

function onRenameKeydown(id: string, event: KeyboardEvent): void {
  if (event.key === "Enter") {
    event.preventDefault();
    void commitRename(id);
    return;
  }
  if (event.key === "Escape") {
    event.preventDefault();
    cancelRename();
  }
}

async function choose(id: string): Promise<void> {
  if (editingId.value) return;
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
    <div class="brand-lockup">
      <img class="mark" src="/icon.svg" alt="" width="22" height="22" />
      <span class="product">oh-my-cursor</span>
    </div>
    <p v-if="repoName !== 'oh-my-cursor'" class="repo" data-testid="repo-name" :title="store.config?.workspaceRoot || ''">
      {{ repoName }}
    </p>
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
      <input
        v-if="editingId === session.id"
        v-model="editDraft"
        class="name-input"
        type="text"
        maxlength="80"
        data-testid="session-rename-input"
        @click.stop
        @blur="commitRename(session.id)"
        @keydown="onRenameKeydown(session.id, $event)"
      />
      <span
        v-else
        class="name"
        :title="'双击重命名'"
        data-testid="session-row-title"
        @dblclick="startRename(session.id, session.title || '未命名', $event)"
      >
        {{ session.title || "未命名" }}
      </span>
      <span v-if="session.status === 'running'" class="when">进行中</span>
      <span v-else class="when">{{ relativeTime(session.updatedAt) }}</span>
      <span class="remove" title="删除" @click="remove(session.id, $event)">×</span>
    </button>
  </aside>
</template>