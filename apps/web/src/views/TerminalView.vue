<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { ApiError, runTerminal } from "../api";

interface Entry {
  command: string;
  output: string;
  exitCode: number;
}

interface Term {
  id: number;
  title: string;
  draft: string;
  busy: boolean;
  entries: Entry[];
}

const shortcuts = ["git status --short", "git diff --stat", "ls"];
let seq = 1;

function createTerm(id: number): Term {
  return { id, title: `终端 ${id}`, draft: "", busy: false, entries: [] };
}

const terms = ref<Term[]>([createTerm(1)]);
const activeId = ref(1);
const pane = ref<HTMLElement | null>(null);
const active = computed(() => terms.value.find((term) => term.id === activeId.value) ?? terms.value[0]);

function addTerm(): void {
  seq += 1;
  terms.value.push(createTerm(seq));
  activeId.value = seq;
}

function closeTerm(id: number): void {
  if (terms.value.length === 1) return;
  const index = terms.value.findIndex((term) => term.id === id);
  terms.value = terms.value.filter((term) => term.id !== id);
  if (activeId.value === id) activeId.value = terms.value[Math.max(0, index - 1)]?.id ?? terms.value[0].id;
}

async function scroll(): Promise<void> {
  await nextTick();
  if (pane.value) pane.value.scrollTop = pane.value.scrollHeight;
}

async function run(command = active.value?.draft ?? ""): Promise<void> {
  const term = active.value;
  const text = command.trim();
  if (!term || !text || term.busy) return;
  term.busy = true;
  term.draft = "";
  try {
    const result = await runTerminal(text);
    term.entries.push({
      command: text,
      output: result.output || (result.timedOut ? "命令超时" : ""),
      exitCode: result.exitCode,
    });
  } catch (caught) {
    term.entries.push({ command: text, output: caught instanceof ApiError ? caught.message : "命令失败", exitCode: 1 });
  } finally {
    term.busy = false;
    if (activeId.value === term.id) await scroll();
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Enter") {
    event.preventDefault();
    void run();
  }
}
</script>

<template>
  <section class="terminal">
    <div class="tabs" role="tablist" aria-label="终端">
      <div v-for="term in terms" :key="term.id" class="tab" :class="{ active: term.id === activeId }">
        <button type="button" class="tab-name" @click="activeId = term.id">
          {{ term.title }}<span v-if="term.busy"> …</span>
        </button>
        <button v-if="terms.length > 1" type="button" class="tab-close" :aria-label="`关闭${term.title}`" @click="closeTerm(term.id)">
          ×
        </button>
      </div>
      <button type="button" class="ghost add" @click="addTerm()">新终端</button>
    </div>
    <div ref="pane" class="screen">
      <p v-if="active && active.entries.length === 0" class="hint">这个终端还没有命令。同一仓库可以同时开多个终端。</p>
      <article v-for="(entry, index) in active?.entries ?? []" :key="index" class="entry">
        <p class="cmd">$ {{ entry.command }}</p>
        <pre class="out">{{ entry.output || " " }}</pre>
        <p class="code">退出码 {{ entry.exitCode }}</p>
      </article>
    </div>
    <form class="composer" @submit.prevent="run()">
      <div class="shortcuts">
        <button v-for="item in shortcuts" :key="item" type="button" class="ghost" :disabled="active?.busy" @click="run(item)">
          {{ item }}
        </button>
      </div>
      <div class="line">
        <span class="prompt">$</span>
        <input
          v-if="active"
          v-model="active.draft"
          type="text"
          enterkeyhint="send"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          placeholder="输入命令"
          aria-label="命令"
          :disabled="active.busy"
          @keydown="onKeydown"
        />
        <button type="submit" class="send" :disabled="!active || active.busy || active.draft.trim().length === 0">运行</button>
      </div>
    </form>
  </section>
</template>

<style scoped>
.terminal {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.tabs {
  flex: none;
  display: flex;
  align-items: center;
  gap: 4px;
  overflow-x: auto;
  padding: 8px 12px;
  border-bottom: 1px solid var(--bg-divider);
}
.tab {
  display: inline-flex;
  align-items: center;
  border-radius: 8px;
  background: transparent;
}
.tab.active {
  background: rgba(62, 200, 255, 0.14);
}
.tab-name,
.tab-close,
.add {
  border: 0;
  background: transparent;
  color: inherit;
  min-height: 36px;
}
.tab-name {
  padding: 0 8px 0 10px;
  white-space: nowrap;
}
.tab-close {
  padding: 0 8px 0 0;
  color: var(--text-muted);
}
.screen {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 16px 16px 8px;
}
.hint,
.code {
  color: var(--text-muted);
  font-size: 13px;
}
.cmd,
.out {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 15px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.cmd {
  color: var(--accent-strong);
}
.entry {
  margin-bottom: 16px;
}
.composer {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px calc(12px + env(safe-area-inset-bottom));
  border-top: 1px solid var(--bg-divider);
  background: var(--bg-elevated);
}
.shortcuts {
  display: flex;
  gap: 8px;
  overflow-x: auto;
}
.line {
  display: flex;
  align-items: center;
  gap: 8px;
}
.prompt {
  color: var(--accent-strong);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.line input {
  flex: 1;
  min-width: 0;
  height: 44px;
  border: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 16px;
}
</style>
