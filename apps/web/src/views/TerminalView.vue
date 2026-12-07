<script setup lang="ts">
import { nextTick, ref } from "vue";
import { ApiError, runTerminal } from "../api";

const draft = ref("");
const busy = ref(false);
const pane = ref<HTMLElement | null>(null);
const entries = ref<Array<{ command: string; output: string; exitCode: number }>>([]);
const shortcuts = ["git status --short", "git diff --stat", "ls"];

async function scroll(): Promise<void> {
  await nextTick();
  if (pane.value) pane.value.scrollTop = pane.value.scrollHeight;
}

async function run(command = draft.value): Promise<void> {
  const text = command.trim();
  if (!text || busy.value) return;
  busy.value = true;
  draft.value = "";
  try {
    const result = await runTerminal(text);
    entries.value.push({ command: text, output: result.output || (result.timedOut ? "命令超时" : ""), exitCode: result.exitCode });
  } catch (caught) {
    entries.value.push({ command: text, output: caught instanceof ApiError ? caught.message : "命令失败", exitCode: 1 });
  } finally {
    busy.value = false;
    await scroll();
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
    <div ref="pane" class="screen">
      <p v-if="entries.length === 0" class="hint">在当前仓库里执行命令。输出显示在这里。</p>
      <article v-for="(entry, index) in entries" :key="index" class="entry">
        <p class="cmd">$ {{ entry.command }}</p>
        <pre class="out">{{ entry.output || " " }}</pre>
        <p class="code">退出码 {{ entry.exitCode }}</p>
      </article>
    </div>
    <form class="composer" @submit.prevent="run()">
      <div class="shortcuts">
        <button v-for="item in shortcuts" :key="item" type="button" class="ghost" :disabled="busy" @click="run(item)">
          {{ item }}
        </button>
      </div>
      <div class="line">
        <span class="prompt">$</span>
        <input
          v-model="draft"
          type="text"
          enterkeyhint="send"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          placeholder="输入命令"
          aria-label="命令"
          :disabled="busy"
          @keydown="onKeydown"
        />
        <button type="submit" class="send" :disabled="busy || draft.trim().length === 0">运行</button>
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
