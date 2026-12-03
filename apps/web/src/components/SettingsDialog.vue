<script setup lang="ts">
import { ref } from "vue";
import { ApiError } from "../api";
import { useSessionStore } from "../stores/session";

const emit = defineEmits<{ close: [] }>();
const store = useSessionStore();
const workspaceRoot = ref(store.config?.workspaceRoot ?? "");
const model = ref(store.config?.model ?? "");
const error = ref("");

async function save(): Promise<void> {
  error.value = "";
  try {
    await store.saveConfig({
      workspaceRoot: workspaceRoot.value,
      model: model.value,
      cursorBin: store.config?.cursorBin ?? "",
    });
    emit("close");
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : "保存失败";
  }
}
</script>

<template>
  <div class="backdrop" @click.self="emit('close')">
    <form class="dialog" @submit.prevent="save">
      <h2>设置</h2>
      <label for="workspace">仓库路径</label>
      <input id="workspace" v-model="workspaceRoot" autocomplete="off" />
      <label for="model">模型（可留空）</label>
      <input id="model" v-model="model" autocomplete="off" />
      <p v-if="error" class="form-error">{{ error }}</p>
      <div class="row">
        <button type="submit" class="send">保存</button>
        <button type="button" class="ghost" @click="emit('close')">取消</button>
      </div>
    </form>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.dialog {
  width: min(420px, 100%);
  background: var(--bg-sidebar);
  border: 1px solid var(--bg-divider);
  border-radius: 10px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

h2 {
  margin: 0 0 4px;
  font-size: 13px;
  font-weight: 600;
}

label {
  color: var(--text-secondary);
}

input {
  width: 100%;
  background: var(--bg-main);
  border: 1px solid var(--bg-divider);
  border-radius: 6px;
  padding: 6px 8px;
}

.form-error {
  margin: 0;
  color: #d98a8a;
}

.row {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}
</style>
