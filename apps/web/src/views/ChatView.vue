<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import type { ComposerResponse, PlanSummary } from "@oh-my-cursor/protocol";
import { ApiError, getComposer, listFiles, listPlans, listRuns, patchComposer } from "../api";
import ChatComposer from "../components/chat/ChatComposer.vue";
import ChatMessageItem from "../components/chat/ChatMessageItem.vue";
import ChatWelcome, { type StarterCard } from "../components/chat/ChatWelcome.vue";
import { buildNavMenuItems, showContextMenu } from "../composables/useContextMenu";
import { latestRunBySession, onRemoteComposerUpdate, shellClientId } from "../composables/useShellSocket";
import { consumePendingDraft, mergeDraftText, PENDING_DRAFT_KEY } from "../draftBridge";
import { useSessionStore } from "../stores/session";

const route = useRoute();
const store = useSessionStore();
const draft = ref("");
const composerRef = ref<InstanceType<typeof ChatComposer> | null>(null);
const notice = ref("");
const mentions = ref<string[]>([]);
const scroller = ref<HTMLElement | null>(null);
const autoFollow = ref(true);
const expandedTools = ref<Set<string>>(new Set());
const sessionPlans = ref<PlanSummary[]>([]);
const apiTyping = ref(false);
const latestRunId = ref<string | null>(null);

let isComposing = false;
let pendingRemoteComposer: ComposerResponse | null = null;
let suppressingDraftSync = false;
let syncTimer = 0;
let apiTypingTimer = 0;
let unsubscribeComposer: (() => void) | null = null;

const repoName = computed(() => {
  const root = store.config?.workspaceRoot ?? "";
  return root.split(/[/\\]/).filter(Boolean).at(-1) || "当前工作区";
});

const runSummaryHref = computed(() => {
  const id = (store.sessionId ? latestRunBySession[store.sessionId]?.id : null) ?? latestRunId.value;
  return id ? `/runs/${id}` : "";
});

function onTranscriptScroll(): void {
  const pane = scroller.value;
  if (!pane) return;
  autoFollow.value = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 80;
}

function applyRemoteComposer(composer: ComposerResponse): void {
  if (composer.sessionId !== store.sessionId) return;
  if (isComposing) {
    pendingRemoteComposer = composer;
    return;
  }
  suppressingDraftSync = true;
  draft.value = composer.draft;
  if (composer.mode !== store.mode) store.mode = composer.mode;
  void nextTick(() => {
    suppressingDraftSync = false;
  });
  if (composer.lastActor === "api" && composer.draft.length > 0) {
    apiTyping.value = true;
    window.clearTimeout(apiTypingTimer);
    apiTypingTimer = window.setTimeout(() => {
      apiTyping.value = false;
    }, 1500);
  } else {
    apiTyping.value = false;
  }
}

function onCompositionStart(): void {
  isComposing = true;
}

function onCompositionEnd(): void {
  isComposing = false;
  if (pendingRemoteComposer) {
    const queued = pendingRemoteComposer;
    pendingRemoteComposer = null;
    applyRemoteComposer(queued);
  }
}

async function syncComposerFromServer(sessionId: string): Promise<void> {
  try {
    const composer = await getComposer(sessionId);
    if (store.sessionId !== sessionId) return;
    if (composer.draft) applyRemoteComposer(composer);
    else apiTyping.value = false;
  } catch {
    // Keep local draft when offline or unreachable.
  }
}

function scheduleComposerSync(): void {
  if (suppressingDraftSync || !store.sessionId) return;
  window.clearTimeout(syncTimer);
  const targetSession = store.sessionId;
  const text = draft.value;
  const mode = store.mode;
  syncTimer = window.setTimeout(() => {
    if (store.sessionId !== targetSession) return;
    void patchComposer(targetSession, {
      draft: text,
      mode,
      clientId: shellClientId,
      actor: "web",
      humanTyping: true,
    }).catch(() => {
      // Offline typing still works locally.
    });
  }, 350);
}

watch(
  () => (typeof route.params.id === "string" ? route.params.id : ""),
  async (routeSessionId) => {
    if (!routeSessionId || routeSessionId === store.sessionId) return;
    notice.value = "";
    try {
      await store.openSession(routeSessionId);
    } catch (caught) {
      notice.value = caught instanceof ApiError ? caught.message : "找不到会话";
    }
  },
  { immediate: true },
);

async function refreshLatestRun(): Promise<void> {
  if (!store.sessionId) {
    latestRunId.value = null;
    return;
  }
  try {
    const list = await listRuns({ sessionId: store.sessionId, limit: 1 });
    latestRunId.value = list[0]?.id ?? null;
  } catch {
    latestRunId.value = null;
  }
}

watch(
  () => store.sessionId,
  (nextId) => {
    autoFollow.value = true;
    expandedTools.value = new Set();
    apiTyping.value = false;
    pendingRemoteComposer = null;
    if (nextId) {
      void syncComposerFromServer(nextId);
      void refreshLatestRun();
    } else {
      latestRunId.value = null;
    }
  },
);

const transcriptScrollKey = computed(() => {
  const items = store.view;
  const last = items[items.length - 1];
  if (!last) return "0";
  const lastTool = last.tools[last.tools.length - 1];
  return [
    items.length,
    last.role,
    last.text.length,
    last.tools.length,
    lastTool?.status ?? "",
    lastTool?.output.length ?? 0,
    last.files.length,
    last.planId ?? "",
  ].join(":");
});

watch(transcriptScrollKey, async () => {
  if (!autoFollow.value) return;
  await nextTick();
  const pane = scroller.value;
  if (pane) pane.scrollTop = pane.scrollHeight;
});

function applyStarter(card: StarterCard): void {
  store.mode = card.mode;
  draft.value = card.prompt;
  composerRef.value?.focusEnd();
}

function recallLastUserMessage(): void {
  const lastUser = [...store.view].reverse().find((item) => item.role === "user" && item.text.trim().length > 0);
  if (!lastUser) return;
  draft.value = lastUser.text;
  composerRef.value?.focusEnd();
}

function toggleTool(id: string): void {
  const next = new Set(expandedTools.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expandedTools.value = next;
}

function mentionQuery(text: string): string | null {
  const match = /(?:^|\s)@([^\s@]*)$/.exec(text);
  return match ? (match[1] ?? "") : null;
}

let mentionTimer = 0;
watch(mentions, async () => {
  await nextTick();
  const pane = scroller.value;
  if (!pane) return;
  const nearBottom = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 120;
  if (nearBottom) pane.scrollTop = pane.scrollHeight;
});

watch(draft, (value) => {
  scheduleComposerSync();
  window.clearTimeout(mentionTimer);
  const query = mentionQuery(value);
  if (query === null) {
    mentions.value = [];
    return;
  }
  mentionTimer = window.setTimeout(() => {
    void listFiles(query)
      .then((result) => {
        mentions.value = result.files;
      })
      .catch(() => {
        mentions.value = [];
      });
  }, 180);
});

watch(
  () => store.mode,
  () => {
    scheduleComposerSync();
  },
);

function pickFile(rel: string): void {
  draft.value = draft.value.replace(/@([^\s@]*)$/, `@${rel} `);
  mentions.value = [];
  composerRef.value?.focusEnd();
}

async function onAttach(file: File): Promise<void> {
  notice.value = "";
  try {
    await store.attach(file);
  } catch (caught) {
    notice.value = caught instanceof ApiError ? caught.message : "文件无效";
  }
}

async function submit(): Promise<void> {
  window.clearTimeout(syncTimer);
  const text = draft.value;
  autoFollow.value = true;
  if (await store.send(text)) {
    suppressingDraftSync = true;
    draft.value = "";
    apiTyping.value = false;
    void nextTick(() => {
      suppressingDraftSync = false;
    });
    notice.value = "";
    mentions.value = [];
    void refreshLatestRun();
  }
}

async function refreshPlans(): Promise<void> {
  if (!store.sessionId) {
    sessionPlans.value = [];
    return;
  }
  try {
    sessionPlans.value = await listPlans(store.sessionId);
  } catch {
    sessionPlans.value = [];
  }
}

function planHref(index: number): string {
  const item = store.view[index];
  if (!item || item.role !== "assistant") return "";
  if (item.planId) return `/plans/${item.planId}`;
  let prompt = "";
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const prev = store.view[cursor];
    if (prev?.role === "user") {
      prompt = prev.mode === "plan" ? prev.text : "";
      break;
    }
  }
  if (!prompt) return "";
  let seen = 0;
  let pending = "";
  for (let cursor = 0; cursor < index; cursor += 1) {
    const current = store.view[cursor];
    if (current?.role === "user" && current.mode === "plan") pending = current.text;
    else if (current?.role === "assistant" && pending) {
      if (pending === prompt) seen += 1;
      pending = "";
    }
  }
  const match = sessionPlans.value
    .filter((plan) => plan.prompt === prompt)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[seen];
  return match ? `/plans/${match.id}` : "";
}

function applyPendingDraft(): void {
  const incoming = consumePendingDraft();
  if (!incoming) return;
  draft.value = mergeDraftText(draft.value, incoming);
  composerRef.value?.focusEnd();
}

function onStorageDraft(event: StorageEvent): void {
  if (event.key === PENDING_DRAFT_KEY && event.newValue) {
    applyPendingDraft();
  }
}

onMounted(() => {
  unsubscribeComposer = onRemoteComposerUpdate((composer) => applyRemoteComposer(composer));
  void refreshPlans();
  if (store.sessionId) {
    void syncComposerFromServer(store.sessionId);
    void refreshLatestRun();
  }
  applyPendingDraft();
  window.addEventListener("focus", applyPendingDraft);
  window.addEventListener("storage", onStorageDraft);
});

onUnmounted(() => {
  unsubscribeComposer?.();
  unsubscribeComposer = null;
  window.clearTimeout(syncTimer);
  window.clearTimeout(apiTypingTimer);
  window.clearTimeout(mentionTimer);
  window.removeEventListener("focus", applyPendingDraft);
  window.removeEventListener("storage", onStorageDraft);
});

watch(
  () => [store.sessionId, store.status] as const,
  () => {
    void refreshPlans();
    void refreshLatestRun();
  },
);
</script>

<template>
  <section class="chat">
    <div ref="scroller" class="transcript" aria-live="polite" @scroll="onTranscriptScroll">
      <p v-if="store.wsNotice" class="ws">{{ store.wsNotice }}</p>

      <ChatWelcome v-if="store.view.length === 0" :repo-name="repoName" @pick="applyStarter" />

      <ChatMessageItem
        v-for="(item, index) in store.view"
        :key="item.id"
        :item="item"
        :expanded-tools="expandedTools"
        :plan-href="planHref(index)"
        @toggle-tool="toggleTool"
      />

      <div v-if="runSummaryHref && store.status !== 'running'" class="run-link-row">
        <router-link
          class="run-link"
          :to="runSummaryHref"
          data-testid="latest-run-link"
          @contextmenu="showContextMenu($event, buildNavMenuItems('任务结论', runSummaryHref))"
        >
          查看本次结论与分享链接 →
        </router-link>
      </div>
    </div>

    <ChatComposer
      ref="composerRef"
      v-model="draft"
      v-model:mode="store.mode"
      :busy="store.busy"
      :pending="store.pending"
      :mentions="mentions"
      :notice="notice"
      :others-running="store.othersRunning"
      :usage-line="store.usageLine"
      :usage-percent="store.usagePercent"
      :api-typing="apiTyping"
      @submit="submit"
      @stop="store.stop()"
      @attach="onAttach"
      @detach="store.detach($event)"
      @pick-file="pickFile"
      @clear-mentions="mentions = []"
      @recall-last="recallLastUserMessage"
      @composition-start="onCompositionStart"
      @composition-end="onCompositionEnd"
    />
  </section>
</template>

<style scoped>
.chat {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.transcript {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  padding: 28px 28px 16px;
}

.transcript:has(:deep(.welcome)) {
  justify-content: center;
}

.ws {
  width: min(780px, 100%);
  margin: 0 auto 12px;
  color: var(--text-muted);
  font-size: 12px;
}

.run-link-row {
  width: min(780px, 100%);
  margin: 8px auto 0;
  display: flex;
  justify-content: flex-end;
}

.run-link {
  color: var(--text-muted);
  font-size: 12.5px;
  text-decoration: none;
}

.run-link:hover {
  color: var(--accent);
  text-decoration: underline;
}
</style>
