<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import {
  ArrowUp,
  Bug,
  ChevronDown,
  ChevronRight,
  Compass,
  FileCode2,
  FileSearch,
  FileText,
  GitCompare,
  ImagePlus,
  ListChecks,
  Paperclip,
  Square,
  Terminal,
  Wrench,
  X,
} from "lucide-vue-next";
import { formatUsageBrief, type ChatMode, type PlanSummary, type ViewTool } from "@oh-my-cursor/protocol";
import { ApiError, listFiles, listPlans } from "../api";
import DiffFileList from "../components/DiffFileList.vue";
import { consumePendingDraft, mergeDraftText, PENDING_DRAFT_KEY } from "../draftBridge";
import { renderMarkdown } from "../markdown";
import { readRecentModels } from "../recentModels";
import { useSessionStore } from "../stores/session";

const store = useSessionStore();
const draft = ref("");
const composerInput = ref<HTMLTextAreaElement | null>(null);
const notice = ref("");
const mentions = ref<string[]>([]);
const scroller = ref<HTMLElement | null>(null);
const autoFollow = ref(true);
const imageInput = ref<HTMLInputElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const modelDraft = ref("");
const expandedTools = ref<Set<string>>(new Set());
const recentModels = ref(readRecentModels());
const sessionPlans = ref<PlanSummary[]>([]);
const modeMenuOpen = ref(false);
const modePopoverRef = ref<HTMLElement | null>(null);

const modes: Array<{ id: ChatMode; label: string; desc: string }> = [
  { id: "agent", label: "智能体", desc: "直接读写文件并执行命令" },
  { id: "plan", label: "计划", desc: "先生成分步方案，确认后执行" },
  { id: "ask", label: "提问", desc: "只读分析代码与解答疑问" },
  { id: "review", label: "审查", desc: "审阅改动与潜在边界问题" },
  { id: "goal", label: "目标", desc: "围绕最终结果持续推进" },
  { id: "debug", label: "调试", desc: "排查报错日志并定位根因" },
];

const modeCopy: Record<ChatMode, { placeholder: string; send: string }> = {
  agent: { placeholder: "描述你想做的事，支持 @ 引用文件或粘贴图片…", send: "发送" },
  plan: { placeholder: "描述需要规划的任务，先输出可执行计划…", send: "生成计划" },
  ask: { placeholder: "询问代码逻辑、架构或模块细节…", send: "提问" },
  review: { placeholder: "输入审查范围（可留空直接审阅当前变更）…", send: "开始审查" },
  goal: { placeholder: "写下期望达成的最终目标…", send: "开始" },
  debug: { placeholder: "粘贴报错信息或描述待排查的现象…", send: "开始调试" },
};

const starterCards: Array<{
  id: string;
  title: string;
  desc: string;
  mode: ChatMode;
  prompt: string;
  icon: "review" | "plan" | "ask" | "debug";
}> = [
  {
    id: "review",
    title: "审查未提交改动",
    desc: "检查当前工作区变更的潜在风险与边界问题",
    mode: "review",
    prompt: "请审查当前工作区未提交的代码改动，指出潜在 bug、边界条件与可优化点。",
    icon: "review",
  },
  {
    id: "plan",
    title: "规划新功能方案",
    desc: "先拆解分步实施方案，确认后再按计划执行",
    mode: "plan",
    prompt: "请先为以下需求生成分步实施方案：",
    icon: "plan",
  },
  {
    id: "ask",
    title: "梳理当前仓库结构",
    desc: "只读分析核心目录、入口文件与模块关系",
    mode: "ask",
    prompt: "请梳理当前仓库的核心目录结构、关键模块边界和主执行流程。",
    icon: "ask",
  },
  {
    id: "debug",
    title: "定位并排查报错",
    desc: "结合日志与代码上下文快速定位异常根因",
    mode: "debug",
    prompt: "请帮我排查以下报错并定位根因，给出最小修复方案：",
    icon: "debug",
  },
];

const repoName = computed(() => {
  const root = store.config?.workspaceRoot ?? "";
  return root.split(/[/\\]/).filter(Boolean).at(-1) || "当前工作区";
});

const currentModeMeta = computed(() => modes.find((item) => item.id === store.mode) ?? modes[0]!);

watch(
  () => store.config?.model,
  (value) => {
    modelDraft.value = value ?? "";
  },
  { immediate: true },
);

const canSend = computed(
  () => !store.busy && (draft.value.trim().length > 0 || store.mode === "review" || store.pending.length > 0),
);
const composerRows = computed(() => Math.min(9, Math.max(2, draft.value.split("\n").length)));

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

watch(
  () => store.view,
  async () => {
    if (!autoFollow.value) return;
    await nextTick();
    const pane = scroller.value;
    if (pane) pane.scrollTop = pane.scrollHeight;
  },
  { deep: true },
);

function toolStatusLabel(status: ViewTool["status"]): string {
  if (status === "running") return "执行中…";
  if (status === "error") return "失败";
  return "已完成";
}

function toolSummary(tool: ViewTool): string {
  const args = tool.args;
  if (args && typeof args === "object") {
    const record = args as Record<string, unknown>;
    if (typeof record.path === "string" && record.path) return `${tool.name} · ${record.path}`;
    if (typeof record.command === "string" && record.command) {
      const cmd = record.command.replace(/\s+/g, " ").trim();
      return `${tool.name} · ${cmd.length > 64 ? `${cmd.slice(0, 64)}…` : cmd}`;
    }
    if (typeof record.pattern === "string" && record.pattern) return `${tool.name} · ${record.pattern}`;
  }
  return tool.name;
}

function toolIconKind(tool: ViewTool): "terminal" | "search" | "file" | "wrench" {
  const name = tool.name.toLowerCase();
  if (name.includes("命令") || name.includes("shell") || name.includes("terminal") || name.includes("bash")) return "terminal";
  if (name.includes("搜索") || name.includes("search") || name.includes("grep") || name.includes("glob")) return "search";
  if (name.includes("文件") || name.includes("read") || name.includes("write") || name.includes("edit")) return "file";
  return "wrench";
}

function cycleMode(step = 1): void {
  const idx = modes.findIndex((item) => item.id === store.mode);
  const next = modes[(idx + step + modes.length) % modes.length];
  if (next) store.mode = next.id;
}

function selectMode(modeId: ChatMode): void {
  store.mode = modeId;
  modeMenuOpen.value = false;
  composerInput.value?.focus();
}

function applyStarter(card: (typeof starterCards)[number]): void {
  store.mode = card.mode;
  draft.value = card.prompt;
  void nextTick(() => {
    const el = composerInput.value;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  });
}

function recallLastUserMessage(): boolean {
  const lastUser = [...store.view].reverse().find((item) => item.role === "user" && item.text.trim().length > 0);
  if (!lastUser) return false;
  draft.value = lastUser.text;
  void nextTick(() => {
    const el = composerInput.value;
    if (!el) return;
    el.setSelectionRange(el.value.length, el.value.length);
  });
  return true;
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Tab" && event.shiftKey) {
    event.preventDefault();
    cycleMode(1);
    return;
  }
  if (event.key === "ArrowUp" && draft.value.length === 0 && !event.metaKey && !event.ctrlKey && !event.altKey) {
    if (recallLastUserMessage()) {
      event.preventDefault();
    }
    return;
  }
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    void submit();
    return;
  }
  if (event.key === "Escape") {
    if (modeMenuOpen.value) {
      event.preventDefault();
      modeMenuOpen.value = false;
      return;
    }
    if (mentions.value.length > 0) {
      event.preventDefault();
      mentions.value = [];
      return;
    }
    if (store.busy) {
      event.preventDefault();
      void store.stop();
    }
  }
}

function toggleTool(id: string): void {
  const next = new Set(expandedTools.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  expandedTools.value = next;
}

function toolOpen(id: string): boolean {
  return expandedTools.value.has(id);
}

async function onMarkdownClick(event: MouseEvent): Promise<void> {
  const target = event.target as HTMLElement | null;
  const btn = target?.closest<HTMLButtonElement>("[data-copy-code]");
  if (!btn) return;
  const block = btn.closest(".code-block");
  const code = block?.querySelector("pre code")?.textContent ?? "";
  if (!code) return;
  try {
    await navigator.clipboard.writeText(code);
    btn.textContent = "已复制";
    window.setTimeout(() => {
      btn.textContent = "复制";
    }, 1600);
  } catch {
    btn.textContent = "复制失败";
    window.setTimeout(() => {
      btn.textContent = "复制";
    }, 1600);
  }
}

async function saveModel(): Promise<void> {
  await store.saveModel(modelDraft.value);
  recentModels.value = readRecentModels();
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
  composerInput.value?.focus();
}

function pastedFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const found: File[] = [];
  for (const file of data.files) found.push(file);
  if (found.length > 0) return found;
  for (const item of data.items) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file) found.push(file);
  }
  return found;
}

function renamePaste(file: File): File {
  const generic = !file.name || file.name === "image.png" || file.name === "blob" || file.name === "untitled";
  if (!generic) return file;
  const type = file.type || "application/octet-stream";
  const ext =
    type === "image/jpeg" ? "jpg" : type === "image/gif" ? "gif" : type === "image/webp" ? "webp" : type.startsWith("image/") ? "png" : "bin";
  const stamp = new Date().toISOString().replace(/\D/g, "").slice(8, 14);
  const name = type.startsWith("image/") ? `粘贴图片-${stamp}.${ext}` : `粘贴文件-${stamp}.${ext}`;
  return new File([file], name, { type });
}

async function onPaste(event: ClipboardEvent): Promise<void> {
  const files = pastedFiles(event.clipboardData).map(renamePaste);
  if (files.length === 0) return;
  event.preventDefault();
  notice.value = "";
  for (const file of files) {
    try {
      await store.attach(file);
    } catch (caught) {
      notice.value = caught instanceof ApiError ? caught.message : "文件无效";
      break;
    }
  }
}

async function onPick(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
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
  void nextTick(() => {
    const el = composerInput.value;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  });
}

function onStorageDraft(event: StorageEvent): void {
  if (event.key === PENDING_DRAFT_KEY && event.newValue) {
    applyPendingDraft();
  }
}

function onDocumentClick(event: MouseEvent): void {
  if (!modeMenuOpen.value) return;
  const root = modePopoverRef.value;
  if (root && !root.contains(event.target as Node)) {
    modeMenuOpen.value = false;
  }
}

onMounted(() => {
  void refreshPlans();
  applyPendingDraft();
  window.addEventListener("focus", applyPendingDraft);
  window.addEventListener("storage", onStorageDraft);
  document.addEventListener("mousedown", onDocumentClick);
});

onUnmounted(() => {
  window.removeEventListener("focus", applyPendingDraft);
  window.removeEventListener("storage", onStorageDraft);
  document.removeEventListener("mousedown", onDocumentClick);
});

watch(
  () => [store.sessionId, store.status] as const,
  () => {
    void refreshPlans();
  },
);

function modeLabel(mode: ChatMode | undefined): string {
  if (mode === "plan") return "计划";
  if (mode === "ask") return "提问";
  if (mode === "review") return "审查";
  if (mode === "goal") return "目标";
  if (mode === "debug") return "调试";
  return "";
}
</script>

<template>
  <section class="chat">
    <div ref="scroller" class="transcript" aria-live="polite" @scroll="onTranscriptScroll">
      <p v-if="store.wsNotice" class="ws">{{ store.wsNotice }}</p>

      <div v-if="store.view.length === 0" class="welcome" data-testid="welcome-workspace">
        <div class="welcome-head">
          <img class="welcome-mark" src="/icon.svg" alt="" width="28" height="28" />
          <p class="welcome-repo">{{ repoName }}</p>
          <h1 class="welcome-title">开始一项编码任务</h1>
        </div>
        <div class="starter-grid">
          <button
            v-for="card in starterCards"
            :key="card.id"
            type="button"
            class="starter-card"
            data-testid="starter-card"
            @click="applyStarter(card)"
          >
            <span class="starter-top">
              <GitCompare v-if="card.icon === 'review'" :size="15" class="starter-icon" aria-hidden="true" />
              <ListChecks v-else-if="card.icon === 'plan'" :size="15" class="starter-icon" aria-hidden="true" />
              <Compass v-else-if="card.icon === 'ask'" :size="15" class="starter-icon" aria-hidden="true" />
              <Bug v-else :size="15" class="starter-icon" aria-hidden="true" />
              <span class="starter-title">{{ card.title }}</span>
            </span>
            <span class="starter-desc">{{ card.desc }}</span>
          </button>
        </div>
      </div>

      <article v-for="(item, index) in store.view" :key="item.id" class="item" :class="item.role">
        <template v-if="item.role === 'user'">
          <span v-if="modeLabel(item.mode)" class="mode-meta">{{ modeLabel(item.mode) }}</span>
          <div v-if="item.attachments.length" class="bubbles">
            <template v-for="file in item.attachments" :key="file.id">
              <img v-if="file.kind === 'image'" class="preview" :src="`/api/attachments/${file.id}`" :alt="file.name" />
              <span class="chip">{{ file.name }}</span>
            </template>
          </div>
          <p v-if="item.text" class="plain">{{ item.text }}</p>
        </template>

        <template v-else-if="item.role === 'assistant'">
          <div v-if="item.tools.length" class="tool-timeline" aria-label="工具执行步骤">
            <div v-for="tool in item.tools" :key="tool.id" class="tool-step" :class="tool.status">
              <button
                type="button"
                class="tool-head"
                :aria-expanded="toolOpen(tool.id)"
                data-testid="tool-step"
                @click="toggleTool(tool.id)"
              >
                <ChevronDown v-if="toolOpen(tool.id)" :size="13" class="tool-chev" aria-hidden="true" />
                <ChevronRight v-else :size="13" class="tool-chev" aria-hidden="true" />
                <Terminal v-if="toolIconKind(tool) === 'terminal'" :size="13" class="tool-ico" aria-hidden="true" />
                <FileSearch v-else-if="toolIconKind(tool) === 'search'" :size="13" class="tool-ico" aria-hidden="true" />
                <FileCode2 v-else-if="toolIconKind(tool) === 'file'" :size="13" class="tool-ico" aria-hidden="true" />
                <Wrench v-else :size="13" class="tool-ico" aria-hidden="true" />
                <span class="tool-summary" :class="{ shimmer: tool.status === 'running' }">{{ toolSummary(tool) }}</span>
                <span class="tool-state" :class="tool.status">{{ toolStatusLabel(tool.status) }}</span>
              </button>
              <div v-if="toolOpen(tool.id)" class="tool-detail">
                <pre class="tool-body">{{ JSON.stringify(tool.args, null, 2) }}</pre>
                <pre v-if="tool.output" class="tool-body tool-out">{{ tool.output }}</pre>
              </div>
            </div>
          </div>

          <div
            v-if="item.text"
            class="markdown"
            @click="onMarkdownClick"
            v-html="renderMarkdown(item.text)"
          />
          <router-link v-if="planHref(index)" class="ghost plan-open" :to="planHref(index)">
            <FileText :size="14" aria-hidden="true" />
            查看计划 →
          </router-link>
          <DiffFileList v-if="item.files.length" :files="item.files" :show-empty="false" compact />
          <p v-if="item.usageTurn" class="usage tabular-nums">本轮 {{ formatUsageBrief(item.usageTurn) }}</p>
        </template>

        <template v-else>
          <p v-if="item.text" class="plain">{{ item.text }}</p>
        </template>
      </article>
    </div>

    <div class="dock">
      <div v-if="store.othersRunning || store.usageLine" class="dock-meta">
        <span v-if="store.othersRunning" class="dock-warn">另有 {{ store.othersRunning }} 个会话正在修改当前仓库</span>
        <span v-if="store.usageLine" class="meter tabular-nums">{{ store.usageLine }}</span>
        <span v-if="store.usagePercent !== null" class="meter-track" :title="`上下文占比约 ${store.usagePercent}%`">
          <span class="meter-fill" :style="{ width: `${store.usagePercent}%` }" />
        </span>
      </div>

      <form class="composer" @submit.prevent="submit">
        <div v-if="store.pending.length" class="pending">
          <span v-for="file in store.pending" :key="file.id" class="chip">
            {{ file.name }}
            <button type="button" class="icon" :aria-label="`移除 ${file.name}`" @click="store.detach(file.id)">
              <X :size="12" aria-hidden="true" />
            </button>
          </span>
        </div>

        <textarea
          ref="composerInput"
          v-model="draft"
          :rows="composerRows"
          :placeholder="modeCopy[store.mode].placeholder"
          @keydown="onKeydown"
          @paste="onPaste"
        />

        <ul v-if="mentions.length" class="mentions">
          <li v-for="file in mentions" :key="file">
            <button type="button" class="mention" @click="pickFile(file)">{{ file }}</button>
          </li>
        </ul>

        <p v-if="notice" class="form-error">{{ notice }}</p>

        <div class="composer-bar">
          <div class="bar-left">
            <div ref="modePopoverRef" class="mode-wrap">
              <button
                type="button"
                class="mode-trigger"
                data-testid="mode-trigger"
                :aria-expanded="modeMenuOpen"
                title="切换模式 (Shift+Tab)"
                @click="modeMenuOpen = !modeMenuOpen"
              >
                <span>{{ currentModeMeta.label }}</span>
                <ChevronDown :size="13" aria-hidden="true" />
              </button>
              <div v-if="modeMenuOpen" class="mode-popover" role="menu" data-testid="mode-menu">
                <button
                  v-for="item in modes"
                  :key="item.id"
                  type="button"
                  class="mode-option"
                  :class="{ active: store.mode === item.id }"
                  role="menuitemradio"
                  :aria-checked="store.mode === item.id"
                  @click="selectMode(item.id)"
                >
                  <span class="mode-option-label">{{ item.label }}</span>
                  <span class="mode-option-desc">{{ item.desc }}</span>
                </button>
                <div class="mode-popover-foot">
                  <span>快捷切换</span>
                  <span class="kbd-hint">Shift+Tab</span>
                </div>
              </div>
            </div>

            <label class="model-inline">
              <span class="sr">模型</span>
              <input
                v-model="modelDraft"
                class="model"
                placeholder="默认模型"
                aria-label="模型"
                list="recent-models"
                @blur="saveModel"
              />
              <datalist id="recent-models">
                <option v-for="name in recentModels" :key="name" :value="name" />
              </datalist>
            </label>
          </div>

          <div class="bar-right">
            <button type="button" class="icon-btn" title="添加图片" aria-label="添加图片" @click="imageInput?.click()">
              <ImagePlus :size="15" aria-hidden="true" />
            </button>
            <button type="button" class="icon-btn" title="添加文件" aria-label="添加文件" @click="fileInput?.click()">
              <Paperclip :size="15" aria-hidden="true" />
            </button>
            <input ref="imageInput" class="hidden" type="file" accept="image/png,image/jpeg,image/gif,image/webp" @change="onPick" />
            <input ref="fileInput" class="hidden" type="file" @change="onPick" />

            <button
              v-if="store.busy"
              type="button"
              class="stop-circle"
              title="停止 (Esc)"
              aria-label="停止"
              @click="store.stop()"
            >
              <Square :size="12" aria-hidden="true" />
            </button>
            <button
              v-else
              type="submit"
              class="send-circle"
              :disabled="!canSend"
              :title="`${modeCopy[store.mode].send} (Ctrl+Enter)`"
              :aria-label="modeCopy[store.mode].send"
            >
              <ArrowUp :size="15" aria-hidden="true" />
            </button>
          </div>
        </div>
      </form>
    </div>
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

.transcript:has(.welcome) {
  justify-content: center;
}

.welcome {
  width: min(740px, 100%);
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 24px;
  padding-bottom: 18px;
}

.welcome-head {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  text-align: center;
}

.welcome-mark {
  display: block;
  margin-bottom: 4px;
}

.welcome-repo {
  margin: 0;
  color: var(--text-muted);
  font-size: 12.5px;
  font-family: var(--font-mono);
}

.welcome-title {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--text);
}

.starter-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.starter-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 5px;
  padding: 13px 15px;
  border-radius: 10px;
  border: 1px solid var(--bg-divider);
  background: var(--bg-elevated);
  text-align: left;
  transition: background-color 120ms ease, border-color 120ms ease;
}

.starter-card:hover {
  background: var(--bg-hover);
  border-color: var(--bg-divider-strong);
}

.starter-top {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--text);
  font-size: 13.5px;
  font-weight: 500;
}

.starter-icon {
  color: var(--text-secondary);
  flex: none;
}

.starter-desc {
  color: var(--text-muted);
  font-size: 12.5px;
  line-height: 1.45;
}

.item {
  width: min(780px, 100%);
  margin: 0 auto 22px;
  word-break: break-word;
}

.item.user {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.item.user .plain {
  max-width: 82%;
  background: var(--bg-surface);
  border: 1px solid var(--bg-divider);
  border-radius: 10px;
  padding: 10px 14px;
  font-size: 14px;
  line-height: 1.6;
}

.mode-meta {
  color: var(--text-muted);
  font-size: 11.5px;
}

.item.assistant {
  font-size: 14.5px;
  line-height: 1.72;
}

.item.error .plain {
  color: var(--red);
  background: rgba(248, 113, 113, 0.08);
  border: 1px solid rgba(248, 113, 113, 0.24);
  border-radius: 8px;
  padding: 10px 13px;
}

.plain {
  margin: 0;
  white-space: pre-wrap;
}

/* Single-line tool timeline */
.tool-timeline {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-bottom: 12px;
}

.tool-step {
  border-radius: 7px;
  overflow: hidden;
}

.tool-head {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12.5px;
  text-align: left;
  transition: background-color 110ms ease, color 110ms ease;
}

.tool-head:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.tool-chev,
.tool-ico {
  color: var(--text-muted);
  flex: none;
}

.tool-summary {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: 12px;
}

.tool-summary.shimmer {
  background: linear-gradient(90deg, var(--text-secondary) 0%, #ffffff 50%, var(--text-secondary) 100%);
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: shimmer-move 1.8s linear infinite;
}

@keyframes shimmer-move {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

.tool-state {
  flex: none;
  font-size: 11.5px;
  color: var(--text-muted);
}

.tool-state.running {
  color: var(--amber);
}

.tool-state.error {
  color: var(--red);
}

.tool-detail {
  margin: 2px 0 6px 20px;
  padding: 8px 10px;
  border-left: 1px solid var(--bg-divider-strong);
  background: rgba(255, 255, 255, 0.02);
  border-radius: 0 6px 6px 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.tool-body {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 11.5px;
  line-height: 1.5;
  overflow: auto;
  max-height: 180px;
  color: var(--text-secondary);
}

.tool-out {
  padding-top: 6px;
  border-top: 1px solid var(--bg-divider);
  color: var(--text);
}

.usage,
.ws {
  color: var(--text-muted);
  font-size: 12px;
  margin: 8px 0 0;
}

.ws {
  width: min(780px, 100%);
  margin: 0 auto 12px;
}

.plan-open {
  margin-top: 10px;
}

.dock {
  flex: none;
  padding: 6px 28px 20px;
}

.dock-meta {
  width: min(780px, 100%);
  margin: 0 auto 6px;
  padding: 0 4px;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.dock-warn {
  color: var(--amber);
  font-size: 12px;
}

.meter {
  color: var(--text-muted);
  font-size: 11.5px;
  margin-left: auto;
}

.meter-track {
  width: 64px;
  height: 3px;
  border-radius: 99px;
  background: var(--bg-divider);
  overflow: hidden;
  flex: none;
}

.meter-fill {
  display: block;
  height: 100%;
  background: var(--text-secondary);
  border-radius: 99px;
}

.composer {
  width: min(780px, 100%);
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 12px 10px 14px;
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider);
  border-radius: 12px;
  transition: border-color 130ms ease, box-shadow 130ms ease;
}

.composer:focus-within {
  border-color: var(--bg-divider-strong);
  box-shadow: 0 0 0 1px rgba(94, 162, 255, 0.25);
}

textarea {
  width: 100%;
  resize: none;
  min-height: 48px;
  max-height: 200px;
  background: transparent;
  border: 0;
  padding: 2px 0;
  font-size: 14px;
  line-height: 1.55;
  color: var(--text);
}

textarea::placeholder {
  color: var(--text-muted);
}

textarea:focus {
  outline: none;
}

.composer-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-top: 2px;
}

.bar-left,
.bar-right {
  display: flex;
  align-items: center;
  gap: 6px;
}

.mode-wrap {
  position: relative;
}

.mode-trigger {
  height: 28px;
  padding: 0 9px;
  border-radius: 6px;
  border: 1px solid var(--bg-divider);
  background: rgba(255, 255, 255, 0.03);
  color: var(--text);
  font-size: 12.5px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  transition: background-color 110ms ease, border-color 110ms ease;
}

.mode-trigger:hover {
  background: var(--bg-hover);
  border-color: var(--bg-divider-strong);
}

.mode-popover {
  position: absolute;
  left: 0;
  bottom: calc(100% + 6px);
  z-index: 30;
  width: 248px;
  padding: 5px;
  border-radius: 10px;
  border: 1px solid var(--bg-divider-strong);
  background: var(--bg-elevated);
  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.52);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.mode-option {
  width: 100%;
  padding: 7px 9px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.mode-option:hover {
  background: var(--bg-hover);
}

.mode-option.active {
  background: var(--bg-active);
}

.mode-option-label {
  color: var(--text);
  font-size: 12.5px;
  font-weight: 500;
}

.mode-option-desc {
  color: var(--text-muted);
  font-size: 11.5px;
}

.mode-popover-foot {
  margin-top: 4px;
  padding: 6px 9px 3px;
  border-top: 1px solid var(--bg-divider);
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--text-muted);
  font-size: 11px;
}

.model-inline {
  display: flex;
  align-items: center;
}

.sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
}

.model {
  width: 11.5rem;
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  transition: background-color 110ms ease, border-color 110ms ease, color 110ms ease;
}

.model:hover,
.model:focus {
  border-color: var(--bg-divider);
  background: var(--bg-main);
  color: var(--text);
}

.send-circle,
.stop-circle {
  width: 30px;
  height: 30px;
  border-radius: 50%;
  border: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  transition: background-color 120ms ease, transform 100ms ease, opacity 120ms ease;
}

.send-circle {
  background: #f3f5f8;
  color: #0f1115;
}

.send-circle:hover:not(:disabled) {
  background: #ffffff;
}

.stop-circle {
  background: rgba(248, 113, 113, 0.16);
  border: 1px solid rgba(248, 113, 113, 0.42);
  color: var(--red);
}

.stop-circle:hover {
  background: rgba(248, 113, 113, 0.25);
}

.pending {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--text-secondary);
  background: var(--bg-main);
  border: 1px solid var(--bg-divider);
  border-radius: 6px;
  padding: 3px 8px;
  font-size: 12px;
}

.icon {
  display: inline-flex;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  padding: 0;
}

.preview {
  display: block;
  max-width: min(240px, 100%);
  max-height: 160px;
  border-radius: 8px;
  border: 1px solid var(--bg-divider);
}

.bubbles {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
}

.mentions {
  list-style: none;
  margin: 0;
  padding: 4px 0 0;
  max-height: 160px;
  overflow: auto;
  border-top: 1px solid var(--bg-divider);
}

.mention {
  width: 100%;
  border: 0;
  background: transparent;
  color: var(--text-secondary);
  text-align: left;
  padding: 5px 6px;
  border-radius: 5px;
  font-family: var(--font-mono);
  font-size: 12px;
}

.mention:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.hidden {
  display: none;
}

.form-error {
  margin: 0;
  color: var(--red);
  font-size: 12.5px;
}
</style>
