<script setup lang="ts">
import "@xterm/xterm/css/xterm.css";
import { useTerminalTabs } from "../composables/useTerminalTabs";

const shortcuts = ["git status --short", "git diff --stat", "ls"];

const {
  terms,
  activeId,
  active,
  pane,
  setContainerRef,
  onScreenScroll,
  addTerm,
  closeTerm,
  stop,
  clearActive,
  reconnectActive,
  runShortcut,
  runStream,
  onStreamKeydown,
} = useTerminalTabs();
</script>

<template>
  <section class="terminal" :data-mode="active?.mode ?? 'connecting'">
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
      <div class="tab-actions">
        <span class="mode-badge" data-testid="terminal-mode">
          {{
            active?.mode === "pty"
              ? "交互式 PTY"
              : active?.mode === "exited"
                ? "已退出"
                : active?.mode === "stream"
                  ? "流式模式"
                  : "连接中…"
          }}
        </span>
        <button
          v-if="active?.mode === 'pty'"
          type="button"
          class="ghost"
          aria-label="发送中断信号"
          @click="stop()"
        >
          停止 (Ctrl+C)
        </button>
        <button v-if="active?.mode === 'exited'" type="button" class="ghost" @click="reconnectActive()">重连</button>
        <button type="button" class="ghost" @click="clearActive()">清屏</button>
      </div>
    </div>

    <p v-if="active?.notice" class="banner">{{ active.notice }}</p>

    <div class="stage">
      <div
        v-for="term in terms"
        v-show="term.id === activeId && term.mode !== 'stream'"
        :key="`pty-${term.id}`"
        class="pty-wrap"
        data-testid="pty-container"
      >
        <div :ref="(el) => setContainerRef(term.id, el)" class="pty-host" />
      </div>

      <div v-if="active?.mode === 'stream'" ref="pane" class="screen" @scroll="onScreenScroll">
        <p v-if="active.entries.length === 0" class="hint">
          当前处于流式命令模式。同一仓库可开多个终端，支持实时流式输出与中断。
        </p>
        <article v-for="(entry, index) in active.entries" :key="index" class="entry">
          <p class="cmd">$ {{ entry.command }}</p>
          <pre class="out">{{ entry.output || " " }}</pre>
          <p v-if="entry.exitCode === null" class="code">运行中…</p>
          <p v-else-if="entry.stopped" class="code">已停止（退出码 {{ entry.exitCode }}）</p>
          <p v-else class="code">退出码 {{ entry.exitCode }}</p>
        </article>
      </div>
    </div>

    <div class="composer">
      <div class="shortcuts">
        <button
          v-for="item in shortcuts"
          :key="item"
          type="button"
          class="ghost"
          :disabled="active?.mode === 'stream' ? active.busy : active?.mode !== 'pty'"
          @click="runShortcut(item)"
        >
          {{ item }}
        </button>
      </div>
      <form v-if="active?.mode === 'stream'" class="line" @submit.prevent="runStream()">
        <span class="prompt">$</span>
        <input
          v-model="active.draft"
          type="text"
          enterkeyhint="send"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          placeholder="输入命令"
          aria-label="命令"
          :disabled="active.busy"
          @keydown="onStreamKeydown"
        />
        <button v-if="active.busy" type="button" class="ghost" @click="stop()">停止</button>
        <button type="submit" class="send" :disabled="active.busy || active.draft.trim().length === 0">运行</button>
      </form>
    </div>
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
  gap: 6px;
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
  background: var(--bg-active);
  color: var(--text);
}
.tab-name,
.tab-close,
.add {
  border: 0;
  background: transparent;
  color: inherit;
  min-height: 30px;
  font-size: 12.5px;
}
.tab-name {
  padding: 0 8px 0 10px;
  white-space: nowrap;
}
.tab-close {
  padding: 0 8px 0 0;
  color: var(--text-muted);
}
.tab-actions {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}
.mode-badge {
  font-size: 12px;
  color: var(--text-muted);
  white-space: nowrap;
}
.banner {
  margin: 0;
  padding: 8px 14px;
  font-size: 12.5px;
  color: var(--text-secondary);
  background: rgba(251, 191, 36, 0.08);
  border-bottom: 1px solid var(--bg-divider);
}
.stage {
  flex: 1;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: column;
}
.pty-wrap {
  flex: 1;
  min-height: 0;
  padding: 10px 14px;
  background: #111214;
  display: flex;
}
.pty-host {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.pty-host :deep(.xterm) {
  height: 100%;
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
  padding: 8px 12px 10px;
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
  height: 40px;
  border: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-size: 15px;
}
</style>
