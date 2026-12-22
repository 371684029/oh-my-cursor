<script setup lang="ts">
import type { FileDiff } from "@oh-my-cursor/protocol";

defineProps<{
  target: FileDiff | null;
}>();

const emit = defineEmits<{
  (e: "cancel"): void;
  (e: "confirm"): void;
}>();
</script>

<template>
  <div v-if="target" class="backdrop" @click.self="emit('cancel')">
    <div class="dialog" role="dialog" aria-modal="true" aria-label="确认撤销改动">
      <h3>确认撤销改动</h3>
      <p v-if="target.untracked" class="dialog-body">
        将永久删除未跟踪文件 <code>{{ target.path }}</code>，此操作无法恢复。
      </p>
      <p v-else class="dialog-body">
        将丢弃 <code>{{ target.path }}</code> 的未暂存修改并恢复到暂存区 / HEAD 版本，此操作无法恢复。
      </p>
      <div class="dialog-actions">
        <button type="button" class="ghost" @click="emit('cancel')">取消</button>
        <button type="button" class="danger-btn" @click="emit('confirm')">确认撤销</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 50;
  background: rgba(0, 0, 0, 0.58);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.dialog {
  width: min(460px, 100%);
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider-strong);
  border-radius: 12px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.58);
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.dialog h3 {
  margin: 0;
  font-size: 15px;
}

.dialog-body {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--text-secondary);
}

.dialog-body code {
  color: var(--text);
  font-family: var(--font-mono);
}

.dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.danger-btn {
  border: 1px solid rgba(248, 113, 113, 0.45);
  background: rgba(248, 113, 113, 0.16);
  color: var(--red);
  border-radius: 7px;
  padding: 6px 14px;
  font-size: 13px;
  cursor: pointer;
}

.danger-btn:hover {
  background: rgba(248, 113, 113, 0.24);
}
</style>
