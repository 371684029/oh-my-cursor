<script setup lang="ts">
import { onUnmounted, ref } from "vue";
import { QUOTA_GUIDE_STEPS, QUOTA_GUIDE_TERMS } from "../../quotaGuide";

defineProps<{
  dshConnected: boolean;
}>();

const copiedCommand = ref("");
let copyTimer = 0;

onUnmounted(() => {
  window.clearTimeout(copyTimer);
});

async function copyCommand(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    copiedCommand.value = text;
    window.clearTimeout(copyTimer);
    copyTimer = window.setTimeout(() => {
      if (copiedCommand.value === text) copiedCommand.value = "";
    }, 1600);
  } catch {
    copiedCommand.value = "";
  }
}
</script>

<template>
  <section class="guide" data-testid="quota-source">
    <div class="guide-head">
      <h2>第一次签到，按这 5 步做</h2>
      <p>顶栏「额度」就是这一页。DSH 的编码对话不管签到，签到用它的插件 Jet Hub。</p>
    </div>
    <p class="guide-now" data-testid="quota-guide-status">
      {{
        dshConnected
          ? "已经读到余额文件。看到「今日可领」就可以点「领取」。"
          : "还没读到余额文件。先做完第 1 到第 3 步，再点右上角「刷新同步」。"
      }}
    </p>
    <ol class="guide-steps">
      <li v-for="(step, index) in QUOTA_GUIDE_STEPS" :key="step.title" :data-testid="`quota-guide-step-${index + 1}`">
        <span class="step-no" aria-hidden="true">{{ index + 1 }}</span>
        <div class="step-body">
          <strong>{{ step.title }}</strong>
          <p v-for="(line, lineIndex) in step.body" :key="lineIndex">{{ line }}</p>
          <div v-if="step.commands" class="step-commands">
            <div v-for="command in step.commands" :key="command.text" class="step-command">
              <span class="command-label">{{ command.label }}</span>
              <code>{{ command.text }}</code>
              <button type="button" class="ghost copy-btn" @click="copyCommand(command.text)">
                {{ copiedCommand === command.text ? "已复制" : "复制" }}
              </button>
            </div>
          </div>
          <p class="step-done">做完的标志：{{ step.done }}</p>
        </div>
      </li>
    </ol>
    <h3>页面上这些字怎么读</h3>
    <dl class="guide-terms">
      <div v-for="term in QUOTA_GUIDE_TERMS" :key="term.word">
        <dt>{{ term.word }}</dt>
        <dd>{{ term.meaning }}</dd>
      </div>
    </dl>
  </section>
</template>

<style scoped>
.guide {
  padding: 16px;
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider);
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.guide-head h2,
.guide h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.guide-head p,
.guide p,
.guide dd {
  margin: 0;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.55;
}

.guide-now {
  margin: 0;
  padding: 8px 10px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--amber) 12%, transparent);
  color: var(--text);
  font-size: 13px;
}

.guide-steps {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.guide-steps > li {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}

.step-no {
  flex: 0 0 22px;
  width: 22px;
  height: 22px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-divider);
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
}

.step-body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.step-body strong {
  font-size: 13px;
}

.step-commands {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.step-command {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 8px;
  border: 1px solid var(--bg-divider);
  border-radius: 6px;
}

.command-label {
  color: var(--text-secondary);
  font-size: 12px;
}

.step-command code {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text);
}

.copy-btn {
  margin-left: auto;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--bg-divider);
  border-radius: 6px;
  font-size: 12px;
}

.step-done {
  color: var(--text);
}

.guide-terms {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.guide-terms div {
  display: grid;
  grid-template-columns: 9.5em 1fr;
  gap: 8px;
}

.guide-terms dt {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}

@media (max-width: 720px) {
  .guide-terms div {
    grid-template-columns: 1fr;
    gap: 2px;
  }
}
</style>
