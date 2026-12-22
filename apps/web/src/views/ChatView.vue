<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import type { PlanSummary } from "@oh-my-cursor/protocol";
import { ApiError, listFiles, listPlans } from "../api";
import ChatComposer from "../components/chat/ChatComposer.vue";
import ChatMessageItem from "../components/chat/ChatMessageItem.vue";
import ChatWelcome, { type StarterCard } from "../components/chat/ChatWelcome.vue";
import { consumePendingDraft, mergeDraftText, PENDING_DRAFT_KEY } from "../draftBridge";
import { useSessionStore } from "../stores/session";

const store = useSessionStore();
const draft = ref("");
const composerRef = ref<InstanceType<typeof ChatComposer> | null>(null);
const notice = ref("");
const mentions = ref<string[]>([]);
const scroller = ref<HTMLElement | null>(null);
const autoFollow = ref(true);
const expandedTools = ref<Set<string>>(new Set());
const sessionPlans = ref<PlanSummary[]>([]);

const repoName = computed(() => {
  const root = store.config?.workspaceRoot ?? "";
  return root.split(/[/\\]/).filter(Boolean).at(-1) || "当前工作区";
});

function onTranscriptScroll(): void {
  const pane = scroller.value;
  if (!pane) return;
  autoFollow.value = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 80;
}

watch(
  () => store.sessionId,
  () => {
    autoFollow.value = true;
    expandedTools.value = new Set();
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
  const text = draft.value;
  autoFollow.value = true;
  if (await store.send(text)) {
    draft.value = "";
    notice.value = "";
    mentions.value = [];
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
  void refreshPlans();
  applyPendingDraft();
  window.addEventListener("focus", applyPendingDraft);
  window.addEventListener("storage", onStorageDraft);
});

onUnmounted(() => {
  window.clearTimeout(mentionTimer);
  window.removeEventListener("focus", applyPendingDraft);
  window.removeEventListener("storage", onStorageDraft);
});

watch(
  () => [store.sessionId, store.status] as const,
  () => {
    void refreshPlans();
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
      @submit="submit"
      @stop="store.stop()"
      @attach="onAttach"
      @detach="store.detach($event)"
      @pick-file="pickFile"
      @clear-mentions="mentions = []"
      @recall-last="recallLastUserMessage"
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
</style>
