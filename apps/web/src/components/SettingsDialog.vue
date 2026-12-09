<script setup lang="ts">
import { onMounted, ref } from "vue";
import { AGENT_CHOICES, agentNeedsGatewayAuth, type AgentId, type ProviderApiBackend } from "@oh-my-cursor/protocol";
import { ApiError, getProvider, putProvider } from "../api";
import { readRecentModels, rememberModel } from "../recentModels";
import { useSessionStore } from "../stores/session";

const emit = defineEmits<{ close: [] }>();
const store = useSessionStore();
const workspaceRoot = ref(store.config?.workspaceRoot ?? "");
const agentId = ref<AgentId>(store.config?.agentId ?? "grok");
const cursorBin = ref(store.config?.cursorBin ?? "");
const model = ref(store.config?.model ?? "");
const token = ref("");
const error = ref("");
const recentModels = ref(readRecentModels());

const providerEnabled = ref(false);
const providerBaseUrl = ref("");
const providerModelId = ref("");
const providerToken = ref("");
const providerBackend = ref<ProviderApiBackend>("chat_completions");
const providerSetDefault = ref(false);
const providerHint = ref("");

const backends: Array<{ id: ProviderApiBackend; label: string }> = [
  { id: "chat_completions", label: "OpenAI 兼容" },
  { id: "messages", label: "Anthropic" },
  { id: "responses", label: "OpenAI Responses" },
];

function splitKeys(raw: string): string[] {
  return raw
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

async function loadProvider(): Promise<void> {
  const provider = await getProvider();
  providerEnabled.value = provider.enabled;
  providerBaseUrl.value = provider.baseUrl;
  providerModelId.value = provider.modelId;
  providerBackend.value = provider.apiBackend;
  providerSetDefault.value = provider.setAsDefault;
  providerHint.value = provider.keyHint;
}

onMounted(() => {
  void loadProvider();
});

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
      agentId: agentId.value,
      model: model.value,
      cursorBin: cursorBin.value,
    });
    recentModels.value = rememberModel(model.value);
    await putProvider({
      enabled: providerEnabled.value,
      baseUrl: providerBaseUrl.value,
      modelId: providerModelId.value,
      apiBackend: providerBackend.value,
      setAsDefault: providerSetDefault.value,
      token: providerToken.value.trim() || undefined,
    });
    providerToken.value = "";
    await loadProvider();
    await store.refresh();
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

      <div class="keys">
        <div class="keys-head">
          <label for="cursor-key">CURSOR_API_KEY（可选）</label>
          <span class="note">官方密钥；可与第三方同时保留</span>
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

      <section class="section">
        <label class="check">
          <input v-model="providerEnabled" type="checkbox" />
          使用第三方推理
        </label>
        <p class="note">保存后会<strong>自动写入</strong>本机 <code>~/.grok/config.toml</code> 的 oh-my-cursor 标记段（密钥仅走环境变量，不进文件）。</p>
        <a class="link" href="/grok-config" target="_blank" rel="noopener noreferrer" @click="emit('close')">打开 grok 配置页编辑完整 toml →</a>
        <template v-if="providerEnabled">
          <label for="provider-base">接口地址</label>
          <input id="provider-base" v-model="providerBaseUrl" placeholder="https://api.example.com/v1" autocomplete="off" />
          <label for="provider-model">模型 ID</label>
          <input id="provider-model" v-model="providerModelId" autocomplete="off" />
          <label for="provider-key">API 密钥</label>
          <input
            id="provider-key"
            v-model="providerToken"
            type="password"
            autocomplete="new-password"
            :placeholder="providerHint ? `已配置 ${providerHint}，留空不改动` : '粘贴密钥'"
          />
          <label class="check default">
            <input v-model="providerSetDefault" type="checkbox" />
            设为 grok 默认模型（写入 <code>[models] default = oh-my-cursor-gateway</code>）
          </label>
          <label for="provider-backend">协议</label>
          <select id="provider-backend" v-model="providerBackend">
            <option v-for="item in backends" :key="item.id" :value="item.id">{{ item.label }}</option>
          </select>
        </template>
      </section>

      <label for="agent">代理</label>
      <select id="agent" v-model="agentId">
        <option v-for="item in AGENT_CHOICES" :key="item.id" :value="item.id">{{ item.label }}</option>
      </select>
      <p v-if="!agentNeedsGatewayAuth(agentId)" class="note">这个代理使用它自己的登录，不读取上面的密钥。</p>
      <label for="workspace">仓库路径</label>
      <input id="workspace" v-model="workspaceRoot" autocomplete="off" />
      <label for="cursor-bin">命令</label>
      <input
        id="cursor-bin"
        v-model="cursorBin"
        autocomplete="off"
        :placeholder="AGENT_CHOICES.find((item) => item.id === agentId)?.defaultCommand"
      />
      <p class="note">留空则使用该代理的默认命令。参数由协议注册表固定。</p>
      <label for="model">对话模型名（第三方一般为 oh-my-cursor-gateway）</label>
      <input id="model" v-model="model" list="recent-models-settings" autocomplete="off" />
      <datalist id="recent-models-settings">
        <option v-for="name in recentModels" :key="name" :value="name" />
      </datalist>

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
  z-index: 50;
  background: rgba(0, 0, 0, 0.58);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.dialog {
  width: min(520px, 100%);
  max-height: min(90vh, 760px);
  overflow: auto;
  background: var(--bg-elevated);
  border: 1px solid var(--bg-divider-strong);
  border-radius: 12px;
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.58);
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

input,
select {
  width: 100%;
  background: var(--bg-main);
  border: 1px solid var(--bg-divider);
  border-radius: 8px;
  padding: 8px 10px;
  color: var(--text);
}

.section {
  padding: 10px 0;
  border-top: 1px solid var(--bg-divider);
  border-bottom: 1px solid var(--bg-divider);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.check {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-weight: 500;
  color: var(--text);
  line-height: 1.4;
}

.check.default {
  font-weight: 400;
  color: var(--text-secondary);
}

.check input {
  width: auto;
  margin-top: 3px;
}

.link {
  color: var(--accent);
  font-size: 14px;
  text-decoration: none;
}

.link:hover {
  text-decoration: underline;
}

.keys {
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

code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.92em;
}

.note strong {
  color: var(--text);
  font-weight: 600;
}
</style>