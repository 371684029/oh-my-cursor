<script setup lang="ts">
import { computed, ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { BookOpen, FolderGit2, Gift, PanelLeftClose, Settings, SquarePen } from "lucide-vue-next";
import { ApiError } from "../api";
import { buildNavMenuItems, buildSessionMenuItems, showContextMenu } from "../composables/useContextMenu";
import { latestRunBySession } from "../composables/useShellSocket";
import { useQuotasStore } from "../stores/quotas";
import { useSessionStore } from "../stores/session";

defineProps<{ open: boolean; collapsed: boolean }>();
const emit = defineEmits<{ close: []; "toggle-collapse": []; "open-palette": [] }>();

const store = useSessionStore();
const quotas = useQuotasStore();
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
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function startRename(id: string, current: string, event: Event): void {
  event.preventDefault();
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

async function startNewChat(): Promise<void> {
  notice.value = "";
  await store.newChat();
  if (route.path !== "/") await router.push("/");
  emit("close");
}

function onSessionClick(id: string, event: MouseEvent): void {
  if (editingId.value === id) {
    event.preventDefault();
    return;
  }
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
  notice.value = "";
  emit("close");
}

async function remove(id: string, event: Event): Promise<void> {
  event.preventDefault();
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
  <aside class="sidebar" :class="{ open, collapsed }" data-testid="session-sidebar">
    <div class="sidebar-top">
      <div class="brand-lockup">
        <img class="mark" src="/icon.svg" alt="" width="20" height="20" />
        <span class="product">oh-my-cursor</span>
        <button
          type="button"
          class="icon-btn"
          title="折叠侧栏 (Ctrl+B)"
          aria-label="折叠侧栏"
          data-testid="collapse-sidebar"
          @click="emit('toggle-collapse')"
        >
          <PanelLeftClose :size="15" aria-hidden="true" />
        </button>
      </div>

      <button type="button" class="new-chat-btn" data-testid="new-chat" @click="startNewChat()">
        <SquarePen :size="14" aria-hidden="true" />
        <span>新对话</span>
      </button>

      <div class="search-row">
        <input v-model="query" class="search" type="search" placeholder="筛选会话…" data-testid="session-search" />
        <button
          type="button"
          class="palette-btn"
          title="命令面板 (Ctrl+K)"
          aria-label="打开命令面板"
          data-testid="sidebar-palette-btn"
          @click="emit('open-palette')"
        >
          ⌘K
        </button>
      </div>

      <p class="repo" data-testid="repo-name" :title="store.config?.workspaceRoot || ''">
        <FolderGit2 :size="13" aria-hidden="true" />
        <span class="repo-text">{{ repoName }}</span>
      </p>
    </div>

    <div class="session-list">
      <p v-if="notice" class="notice">{{ notice }}</p>
      <p v-if="store.sessions.length === 0" class="empty" data-testid="session-empty">还没有对话</p>
      <p v-else-if="visible.length === 0" class="empty">没有匹配的对话</p>
      <router-link
        v-for="session in visible"
        :key="session.id"
        :to="`/sessions/${session.id}`"
        class="row"
        :class="{ active: session.id === store.sessionId }"
        data-testid="session-row"
        @click="onSessionClick(session.id, $event)"
        @contextmenu="showContextMenu($event, buildSessionMenuItems(session.id))"
      >
        <i v-if="session.status === 'running'" class="dot running" aria-label="运行中" />
        <i v-else-if="session.status === 'error'" class="dot error" aria-label="异常" />
        <input
          v-if="editingId === session.id"
          v-model="editDraft"
          class="name-input"
          type="text"
          maxlength="80"
          data-testid="session-rename-input"
          @click.prevent.stop
          @blur="commitRename(session.id)"
          @keydown="onRenameKeydown(session.id, $event)"
        />
        <span
          v-else
          class="name"
          title="双击重命名，右键可新标签页打开"
          data-testid="session-row-title"
          @dblclick="startRename(session.id, session.title || '未命名', $event)"
        >
          {{ session.title || "未命名" }}
        </span>
        <span v-if="latestRunBySession[session.id]?.source === 'api'" class="api-tag">API</span>
        <span v-if="session.status === 'running'" class="when">进行中</span>
        <span v-else class="when">{{ relativeTime(session.updatedAt) }}</span>
        <span class="remove" title="删除会话" aria-label="删除会话" @click="remove(session.id, $event)">×</span>
      </router-link>
    </div>

    <router-link
      v-if="quotas.claimableCount > 0"
      class="claim-banner"
      to="/quotas?filter=claimable"
      :title="`当前有 ${quotas.claimableCount} 个平台有积分可领取`"
      data-testid="sidebar-claimable"
      @click="emit('close')"
      @contextmenu="showContextMenu($event, buildNavMenuItems('额度', '/quotas?filter=claimable'))"
    >
      <span class="claim-banner-left">
        <Gift :size="13" aria-hidden="true" />
        <span>今日可领积分</span>
      </span>
      <span class="claim-banner-count tabular-nums">{{ quotas.claimableCount }} 家</span>
    </router-link>

    <div class="sidebar-footer">
      <span class="status" :title="store.connectionTitle">
        <i class="dot" :class="{ live: store.connectionLive }" />
        <span class="status-text">{{ store.connection }}</span>
      </span>
      <div class="footer-links">
        <router-link
          class="ghost"
          :class="{ 'nav-active': route.path.startsWith('/docs') }"
          to="/docs"
          data-testid="open-docs"
          title="使用文档与接口说明"
          @click="emit('close')"
          @contextmenu="showContextMenu($event, buildNavMenuItems('使用文档', '/docs'))"
        >
          <BookOpen :size="14" aria-hidden="true" />
          文档
        </router-link>
        <router-link
          class="ghost"
          :class="{ 'nav-active': route.path.startsWith('/settings') }"
          to="/settings"
          data-testid="open-settings"
          @click="emit('close')"
          @contextmenu="showContextMenu($event, buildNavMenuItems('设置', '/settings'))"
        >
          <Settings :size="14" aria-hidden="true" />
          设置
        </router-link>
      </div>
    </div>
  </aside>
</template>

<style scoped>
.row {
  text-decoration: none;
}

.api-tag {
  flex: none;
  font-size: 10px;
  line-height: 1;
  color: var(--accent);
  opacity: 0.9;
  font-weight: 600;
}

.claim-banner {
  margin: 0 10px 8px;
  padding: 7px 10px;
  border-radius: 7px;
  border: 1px solid rgba(251, 191, 36, 0.22);
  background: rgba(251, 191, 36, 0.06);
  color: var(--text-secondary);
  font-size: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  text-decoration: none;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}

.claim-banner:hover {
  background: rgba(251, 191, 36, 0.12);
  border-color: rgba(251, 191, 36, 0.36);
  color: var(--text);
}

.claim-banner-left {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--amber);
  font-weight: 500;
}

.claim-banner-count {
  color: var(--text);
  font-weight: 500;
}

.status-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.footer-links {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: none;
}
</style>