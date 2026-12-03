<script setup lang="ts">
import { ref, watch } from "vue";

const props = defineProps<{
  open: boolean;
  workspaceRoot: string;
  model: string;
  error: string;
}>();

const emit = defineEmits<{
  close: [];
  save: [workspaceRoot: string, model: string];
}>();

const workspace = ref(props.workspaceRoot);
const modelName = ref(props.model);

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    workspace.value = props.workspaceRoot;
    modelName.value = props.model;
  },
);
</script>

<template>
  <div v-if="open" class="overlay" data-testid="settings-dialog" @click.self="emit('close')">
    <form class="dialog" @submit.prevent="emit('save', workspace, modelName)">
      <h2>设置</h2>
      <label class="field">
        <span>仓库路径</span>
        <input v-model="workspace" class="text-input" data-testid="settings-workspace" placeholder="/绝对路径/仓库" />
      </label>
      <label class="field">
        <span>模型（可留空）</span>
        <input v-model="modelName" class="text-input" data-testid="settings-model" placeholder="留空则使用默认模型" />
      </label>
      <p v-if="error" class="field-error" data-testid="settings-error">{{ error }}</p>
      <div class="dialog-actions">
        <button class="ghost-button" type="button" @click="emit('close')">取消</button>
        <button class="primary-button" type="submit" data-testid="settings-save">保存</button>
      </div>
    </form>
  </div>
</template>
