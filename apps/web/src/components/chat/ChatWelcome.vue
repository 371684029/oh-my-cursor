<script setup lang="ts">
import { Bug, Compass, GitCompare, ListChecks } from "lucide-vue-next";
import type { ChatMode } from "@oh-my-cursor/protocol";

export interface StarterCard {
  id: string;
  title: string;
  desc: string;
  mode: ChatMode;
  prompt: string;
  icon: "review" | "plan" | "ask" | "debug";
}

defineProps<{
  repoName: string;
}>();

const emit = defineEmits<{
  (e: "pick", card: StarterCard): void;
}>();

const starterCards: StarterCard[] = [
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
</script>

<template>
  <div class="welcome" data-testid="welcome-workspace">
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
        @click="emit('pick', card)"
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
</template>

<style scoped>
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
</style>
