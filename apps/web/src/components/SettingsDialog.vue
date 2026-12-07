<script setup lang="ts">
import { ref } from "vue";
import { ApiError } from "../api";
import { readRecentModels, rememberModel } from "../recentModels";
import { useSessionStore } from "../stores/session";

const emit = defineEmits<{ close: [] }>();
const store = useSessionStore();
const workspaceRoot = ref(store.config?.workspaceRoot ?? "");
const model = ref(store.config?.model ?? "");
const token = ref("");
const error = ref("");
const recentModels = ref(readRecentModels());

function splitKeys(raw: string): string[] {
  return raw
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

async function addKeys(): Promise<void> {
  const parts = splitKeys(token.value);
  for (const part of parts) {
    await store.saveKey(part);
  }
  token.value = "";
}

async function save(): Promise<void> {
  error.value = "";
  try {
    if (token.value.trim()) await addKeys();
    await store.saveConfig({
      workspaceRoot: workspaceRoot.value,
      model: model.value,
      cursorBin: store.config?.cursorBin ?? "",
    });
    recentModels.value = rememberModel(model.value);
    emit("close");
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : "保存失败";
  }
}

async function add(): Promise<void> {
  error.value = "";
  if (!token.value.trim()) return;
  try {
    await addKeys();
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : "密钥无效";
  }
}

async function remove(id: string): Promise<void> {
  error.value = "";
  try {
    await store.deleteKey(id);
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : "移除失败";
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
      <input id="model" v-model="model" list="recent-models-settings" autocomplete="off" />
      <datalist id="recent-models-settings">
        <option v-for="name in recentModels" :key="name" :value="name" />
      </datalist>

      <div class="keys">
        <div class="keys-head">
          <label for="cursor-key">CURSOR_API_KEY</label>
          <span class="note">可以配置多条，失败时自动换下一条</span>
        </div>
        <p v-if="(store.config?.keys.length ?? 0) === 0" class="note">还没有配置</p>
        <ul v-else>
          <li v-for="item in store.config?.keys ?? []" :key="item.id">
            <span class="hint">{{ item.hint }}</span>
            <span class="note">{{ item.source === "env" ? "环境变量" : "设置" }}</span>
            <button v-if="item.source === 'local'" type="button" class="ghost" @click="remove(item.id)">移除</button>
          </li>
        </ul>
        <div class="add">
          <input
            id="cursor-key"
            v-model="token"
            type="password"
            autocomplete="new-password"
            placeholder="粘贴一条或多条，用逗号或换行分开"
            @keydown.enter.prevent="add"
          />
          <button type="button" class="ghost" :disabled="token.trim().length === 0" @click="add">添加</button>
        </div>
      </div>

      <p v-if="error" class="form-error">{{ error }}</p>
      <div class="row">
        <button type="button" class="ghost" @click="emit('close')">取消</button>
        <button type="submit" class="send">保存</button>
      </div>
    </form>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.55);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.dialog {
  width: min(480px, 100%);
  max-height: min(640px, calc(100vh - 48px));
  overflow: auto;
  background: #0d1524;
  border: 1px solid var(--bg-divider);
  border-radius: 18px;
  box-shadow: 0 24px 80px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(62, 200, 255, 0.08);
  padding: 22px 22px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

h2 {
  margin: 0 0 6px;
  font-size: 16px;
  font-weight: 600;
}

label,
.note {
  color: var(--text-secondary);
}

input {
  width: 100%;
  background: var(--bg-main);
  border: 1px solid var(--bg-divider);
  border-radius: 8px;
  padding: 8px 10px;
}

.keys {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.keys-head,
li,
.add {
  display: flex;
  align-items: center;
  gap: 10px;
}

.keys-head .note,
li .note {
  margin-right: auto;
  color: var(--text-muted);
}

ul {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.hint {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.add input {
  flex: 1;
}

.form-error {
  margin: 0;
  color: #d98a8a;
}

.row {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 8px;
}
</style>
