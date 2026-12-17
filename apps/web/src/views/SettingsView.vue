<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import {
  AGENT_CHOICES,
  agentNeedsGatewayAuth,
  type AgentId,
  type NotifyLevel,
  type ProviderApiBackend,
} from "@oh-my-cursor/protocol";
import { ApiError, getNotify, getProvider, putNotify, putProvider } from "../api";
import { markSystemNotifyAsked } from "../completionNotice";
import { useSessionStore } from "../stores/session";

const store = useSessionStore();
const workspaceRoot = ref("");
const agentId = ref<AgentId>("grok");
const cursorBin = ref("");
const token = ref("");
const error = ref("");
const notice = ref("");
const hydrated = ref(false);

const providerEnabled = ref(false);
const providerBaseUrl = ref("");
const providerModelId = ref("");
const providerToken = ref("");
const providerBackend = ref<ProviderApiBackend>("chat_completions");
const providerSetDefault = ref(false);
const providerHint = ref("");

const notifyLevel = ref<NotifyLevel>("all");
const webhook = ref("");
const secret = ref("");
const webhookConfigured = ref(false);
const secretConfigured = ref(false);
const clearWebhook = ref(false);
const clearSecret = ref(false);
const notifyPermission = ref(typeof Notification === "undefined" ? "unsupported" : Notification.permission);

const backends: Array<{ id: ProviderApiBackend; label: string }> = [
  { id: "chat_completions", label: "OpenAI 兼容" },
  { id: "messages", label: "Anthropic" },
  { id: "responses", label: "OpenAI Responses" },
];

const choice = computed(() => AGENT_CHOICES.find((item) => item.id === agentId.value) ?? AGENT_CHOICES[1]);
const needsGateway = computed(() => agentNeedsGatewayAuth(agentId.value));
const launchLine = computed(() => {
  const command = cursorBin.value.trim() || choice.value?.defaultCommand || "";
  const args = choice.value?.fixedArgs ?? "";
  return args ? `${command} ${args}` : command;
});

function splitKeys(raw: string): string[] {
  return raw
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

watch(
  () => store.config,
  (config) => {
    if (!config || hydrated.value) return;
    workspaceRoot.value = config.workspaceRoot;
    agentId.value = config.agentId;
    cursorBin.value = config.cursorBin;
    hydrated.value = true;
  },
  { immediate: true },
);

watch(agentId, (next, prev) => {
  if (!hydrated.value || next === prev) return;
  const saved = store.config;
  if (!saved) return;
  cursorBin.value = next === saved.agentId ? saved.cursorBin : "";
});

async function loadProvider(): Promise<void> {
  const provider = await getProvider();
  providerEnabled.value = provider.enabled;
  providerBaseUrl.value = provider.baseUrl;
  providerModelId.value = provider.modelId;
  providerBackend.value = provider.apiBackend;
  providerSetDefault.value = provider.setAsDefault;
  providerHint.value = provider.keyHint;
}

async function loadNotify(): Promise<void> {
  const notify = await getNotify();
  notifyLevel.value = notify.level;
  webhookConfigured.value = notify.webhookConfigured;
  secretConfigured.value = notify.secretConfigured;
  store.setNotifyLevel(notify.level);
}

onMounted(() => {
  void loadProvider();
  void loadNotify();
});

async function allowSystemNotify(): Promise<void> {
  if (typeof Notification === "undefined" || Notification.permission !== "default") return;
  markSystemNotifyAsked();
  try {
    notifyPermission.value = await Notification.requestPermission();
  } catch {
    notifyPermission.value = "denied";
  }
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
  notice.value = "";
  try {
    if (token.value.trim()) await addKeys();
    await store.saveConfig({
      workspaceRoot: workspaceRoot.value,
      agentId: agentId.value,
      model: "",
      cursorBin: cursorBin.value,
    });
    await putProvider({
      enabled: providerEnabled.value,
      baseUrl: providerBaseUrl.value,
      modelId: providerModelId.value,
      apiBackend: providerBackend.value,
      setAsDefault: providerSetDefault.value,
      token: providerToken.value.trim() || undefined,
    });
    providerToken.value = "";
    await putNotify({
      level: notifyLevel.value,
      ...(webhook.value.trim() ? { webhook: webhook.value.trim() } : {}),
      ...(secret.value.trim() ? { secret: secret.value.trim() } : {}),
      ...(clearWebhook.value ? { clearWebhook: true } : {}),
      ...(clearSecret.value ? { clearSecret: true } : {}),
    });
    webhook.value = "";
    secret.value = "";
    clearWebhook.value = false;
    clearSecret.value = false;
    await loadProvider();
    await loadNotify();
    await store.refresh();
    notice.value = "已保存";
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : "保存失败";
  }
}

async function add(): Promise<void> {
  error.value = "";
  notice.value = "";
  if (!token.value.trim()) return;
  try {
    await addKeys();
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : "密钥无效";
  }
}

async function remove(id: string): Promise<void> {
  error.value = "";
  notice.value = "";
  try {
    await store.deleteKey(id);
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : "移除失败";
  }
}
</script>

<template>
  <form class="page" data-testid="settings-page" @submit.prevent="save">
    <div class="sheet">
      <header class="head">
        <h1>设置</h1>
        <p class="note">选择执行这次对话的代理、仓库路径和密钥。</p>
      </header>

      <section class="section">
        <h2>代理</h2>
        <label for="agent">代理</label>
        <select id="agent" v-model="agentId" data-testid="settings-agent">
          <option v-for="item in AGENT_CHOICES" :key="item.id" :value="item.id">{{ item.label }}</option>
        </select>
        <p v-if="!needsGateway" class="note">这个代理使用它自己的登录，网关不会把下面的密钥注入它。</p>
        <label for="cursor-bin">命令</label>
        <input
          id="cursor-bin"
          v-model="cursorBin"
          autocomplete="off"
          data-testid="settings-command"
          :placeholder="choice?.defaultCommand"
        />
        <p class="note">留空则使用该代理的默认命令。启动为 <code>{{ launchLine }}</code></p>
      </section>

      <section class="section">
        <h2>仓库路径</h2>
        <label for="workspace">本机仓库根目录</label>
        <input id="workspace" v-model="workspaceRoot" autocomplete="off" data-testid="settings-workspace" />
      </section>

      <section class="section">
        <h2>密钥</h2>
        <div class="keys-head">
          <label for="cursor-key">CURSOR_API_KEY</label>
          <span class="note">{{ needsGateway ? "官方密钥；可与第三方同时保留" : "Cursor 与 grok build 才会读取" }}</span>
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
      </section>

      <section class="section">
        <h2>第三方推理</h2>
        <label class="check">
          <input v-model="providerEnabled" type="checkbox" />
          使用第三方推理
        </label>
        <p class="note">保存后会<strong>自动写入</strong>本机 <code>~/.grok/config.toml</code> 的 oh-my-cursor 标记段（密钥仅走环境变量，不进文件）。</p>
        <router-link class="link" to="/grok-config">打开 grok 配置页编辑完整 toml →</router-link>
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

      <section class="section">
        <h2>通知</h2>
        <p class="note">系统通知只在离开浏览器时出现。飞书在每一轮结束时再发一条，人正在看对话也会发。自己按停止不发。</p>
        <div class="choices" data-testid="notify-level">
          <label class="check"><input v-model="notifyLevel" type="radio" value="all" /> 完成和失败</label>
          <label class="check"><input v-model="notifyLevel" type="radio" value="failures" /> 仅失败</label>
          <label class="check"><input v-model="notifyLevel" type="radio" value="off" /> 关闭</label>
        </div>
        <p v-if="notifyPermission === 'denied'" class="note" data-testid="notify-denied">
          浏览器已拒绝系统通知，需要在浏览器设置里重新允许。
        </p>
        <button
          v-else-if="notifyPermission === 'default'"
          type="button"
          class="ghost"
          data-testid="notify-allow"
          @click="allowSystemNotify()"
        >
          允许系统通知
        </button>
        <label for="feishu-hook">飞书自定义机器人</label>
        <input
          id="feishu-hook"
          v-model="webhook"
          type="password"
          autocomplete="new-password"
          data-testid="feishu-webhook"
          :placeholder="webhookConfigured ? '已配置，留空不改动' : 'https://open.feishu.cn/open-apis/bot/v2/hook/…'"
        />
        <button v-if="webhookConfigured" type="button" class="ghost" data-testid="feishu-clear" @click="clearWebhook = true">
          {{ clearWebhook ? "保存后清除" : "清除飞书地址" }}
        </button>
        <label for="feishu-secret">签名校验（可选）</label>
        <input
          id="feishu-secret"
          v-model="secret"
          type="password"
          autocomplete="new-password"
          data-testid="feishu-secret"
          :placeholder="secretConfigured ? '已配置，留空不改动' : '留空表示不校验'"
        />
        <button v-if="secretConfigured" type="button" class="ghost" @click="clearSecret = true">
          {{ clearSecret ? "保存后清除" : "清除签名" }}
        </button>
      </section>

      <p v-if="notice" class="ok" data-testid="settings-notice">{{ notice }}</p>
      <p v-if="error" class="form-error">{{ error }}</p>
      <div class="actions">
        <button type="submit" class="send" data-testid="settings-save">保存</button>
      </div>
    </div>
  </form>
</template>

<style scoped>
.page {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.sheet {
  max-width: 720px;
  margin: 0 auto;
  padding: 28px 24px 48px;
  display: flex;
  flex-direction: column;
  gap: 22px;
}

.head h1 {
  margin: 0 0 8px;
  font-size: 18px;
  font-weight: 600;
}

h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 18px;
  border-top: 1px solid var(--bg-divider);
}

label,
.note {
  color: var(--text-secondary);
}

.note {
  margin: 0;
  line-height: 1.5;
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

.choices {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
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

.ok {
  margin: 0;
  color: #7fc99a;
}

.actions {
  display: flex;
  justify-content: flex-end;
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
