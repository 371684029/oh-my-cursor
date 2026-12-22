<script setup lang="ts">
defineProps<{
  draft: string;
  notice: string;
}>();

const emit = defineEmits<{
  (e: "update:draft", value: string): void;
  (e: "save"): void;
}>();
</script>

<template>
  <section class="dsh-bar" data-testid="dsh-config-bar">
    <div class="dsh-bar-head">
      <label for="dsh-home-input">Jet Hub 数据目录。余额读 <code>jet-hub/cache/balance-readings.json</code></label>
      <span class="muted">留空使用 <code>$DSH_HOME</code>，否则 <code>~/.dsh</code></span>
    </div>
    <form class="dsh-bar-form" @submit.prevent="emit('save')">
      <input
        id="dsh-home-input"
        :value="draft"
        type="text"
        class="dsh-input"
        placeholder="例如 /Users/you/.dsh（留空使用默认路径）"
        autocomplete="off"
        @input="emit('update:draft', ($event.target as HTMLInputElement).value)"
      />
      <button type="submit" class="ghost action-btn">保存并同步</button>
    </form>
    <p v-if="notice" class="ok-text">{{ notice }}</p>
  </section>
</template>

<style scoped>
.dsh-bar {
  padding: 14px 16px;
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider);
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dsh-bar-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 12.5px;
  color: var(--text-secondary);
}

.dsh-bar-head code {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text);
}

.dsh-bar-form {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dsh-input {
  flex: 1;
  min-width: 0;
  height: 34px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--bg-divider);
  background: var(--bg-main);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12.5px;
}

.action-btn {
  height: 34px;
  padding: 0 12px;
  border: 1px solid var(--bg-divider);
  border-radius: 7px;
}

.ok-text {
  margin: 0;
  font-size: 12.5px;
  color: var(--green);
}

.muted {
  color: var(--text-muted);
}
</style>
