<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import {
  AGENT_CHOICES,
  agentNeedsGatewayAuth,
  type AgentId,
  type ProviderApiBackend,
  type ShareTtl,
} from "@oh-my-cursor/protocol";
import {
  ApiError,
  getApiV1Health,
  getCollabConfig,
  getProvider,
  putCollabConfig,
  putProvider,
  revokeAllShares,
  testWebhook,
} from "../api";
import { collabConfigState } from "../composables/useShellSocket";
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

const collabFollowFocus = ref(true);
const collabAutoShare = ref(true);
const collabShareTtl = ref<ShareTtl>("permanent");
const collabPublicBaseUrl = ref("");
const collabRetentionRuns = ref(200);
const collabCallbackUrl = ref("");
const apiTokenEnabled = ref(false);
const callbackAllowlistReady = ref(false);
const webhookTesting = ref(false);
const webhookFeedback = ref("");
const confirmingRevokeAll = ref(false);
const revokeFeedback = ref("");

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

async function loadCollab(): Promise<void> {
  try {
    const [cfg, v1] = await Promise.all([getCollabConfig(), getApiV1Health()]);
    collabFollowFocus.value = cfg.followFocus;
    collabAutoShare.value = cfg.autoShare;
    collabShareTtl.value = cfg.shareTtl;
    collabPublicBaseUrl.value = cfg.publicBaseUrl;
    collabRetentionRuns.value = cfg.artifactRetentionRuns;
    collabCallbackUrl.value = cfg.defaultCallbackUrl;
    collabConfigState.value = cfg;
    apiTokenEnabled.value = v1.tokenEnabled;
    callbackAllowlistReady.value = v1.callbackAllowlistConfigured;
  } catch {
    // Keep defaults if v1 endpoint unavailable.
  }
}

onMounted(() => {
  void loadProvider();
  void loadCollab();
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
    const savedCollab = await putCollabConfig({
      followFocus: collabFollowFocus.value,
      autoShare: collabAutoShare.value,
      shareTtl: collabShareTtl.value,
      publicBaseUrl: collabPublicBaseUrl.value.trim(),
      artifactRetentionRuns: Number(collabRetentionRuns.value) || 200,
      defaultCallbackUrl: collabCallbackUrl.value.trim(),
    });
    collabConfigState.value = savedCollab;
    providerToken.value = "";
    await loadProvider();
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

async function runWebhookTest(): Promise<void> {
  webhookTesting.value = true;
  webhookFeedback.value = "";
  try {
    const result = await testWebhook(collabCallbackUrl.value.trim() || undefined);
    webhookFeedback.value = result.status === "delivered" ? "测试回调已送达" : result.lastError || "回调发送失败";
  } catch (caught) {
    webhookFeedback.value = caught instanceof ApiError ? caught.message : "回调发送失败";
  } finally {
    webhookTesting.value = false;
  }
}

async function handleRevokeAll(): Promise<void> {
  if (!confirmingRevokeAll.value) {
    confirmingRevokeAll.value = true;
    revokeFeedback.value = "";
    return;
  }
  confirmingRevokeAll.value = false;
  try {
    const result = await revokeAllShares();
    revokeFeedback.value = `已撤销 ${result.revoked} 条分享链接`;
  } catch (caught) {
    revokeFeedback.value = caught instanceof ApiError ? caught.message : "撤销失败";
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

      <section class="section" data-testid="collab-settings">
        <h2>上下游协作与分享</h2>
        <router-link class="link" to="/docs" data-testid="settings-open-docs">查看 3.0.0 操作说明与接口文档 →</router-link>
        <label class="check">
          <input v-model="collabFollowFocus" type="checkbox" data-testid="collab-follow-focus" />
          跟随上游切换会话
        </label>
        <p class="note">开启后，上游请求聚焦会话时，当前窗口会自动切换（带 <code>?pin=1</code> 的独立标签页不受影响）。</p>

        <label class="check">
          <input v-model="collabAutoShare" type="checkbox" data-testid="collab-auto-share" />
          任务结束后自动生成脱敏分享链接
        </label>
        <p class="note">自动为日志、Diff、计划与结论生成只读快照链接。</p>

        <label for="share-ttl">分享链接有效期</label>
        <select id="share-ttl" v-model="collabShareTtl" data-testid="collab-share-ttl">
          <option value="permanent">永久</option>
          <option value="7d">7 天</option>
          <option value="30d">30 天</option>
        </select>

        <label for="public-base-url">对外链接前缀（可选）</label>
        <input
          id="public-base-url"
          v-model="collabPublicBaseUrl"
          autocomplete="off"
          placeholder="例如 https://agent.internal.example.com"
          data-testid="collab-public-base-url"
        />

        <label for="artifact-retention">快照保留最近任务数</label>
        <input
          id="artifact-retention"
          v-model.number="collabRetentionRuns"
          type="number"
          min="10"
          max="5000"
          data-testid="collab-retention"
        />

        <label for="default-callback-url">默认完成回调地址（可选）</label>
        <div class="add">
          <input
            id="default-callback-url"
            v-model="collabCallbackUrl"
            autocomplete="off"
            placeholder="https://downstream.example.com/webhook"
            data-testid="collab-callback-url"
          />
          <button
            type="button"
            class="ghost"
            :disabled="webhookTesting || !collabCallbackUrl.trim()"
            @click="runWebhookTest"
          >
            {{ webhookTesting ? "发送中…" : "测试回调" }}
          </button>
        </div>
        <p v-if="webhookFeedback" class="note">{{ webhookFeedback }}</p>
        <p class="note">
          控制接口保护：{{ apiTokenEnabled ? "已启用 Bearer 令牌校验" : "仅限本机回环访问（可设置 OH_MY_CURSOR_API_TOKEN 启用令牌）" }}；
          回调目标白名单：{{ callbackAllowlistReady ? "已配置" : "未配置（设置 OH_MY_CURSOR_CALLBACK_ALLOWLIST 后生效）" }}
        </p>

        <div class="revoke-row">
          <button type="button" class="ghost danger-btn" data-testid="revoke-all-shares" @click="handleRevokeAll">
            {{ confirmingRevokeAll ? "再次点击确认撤销全部" : "一键撤销所有分享链接" }}
          </button>
          <button v-if="confirmingRevokeAll" type="button" class="ghost" @click="confirmingRevokeAll = false">取消</button>
          <span v-if="revokeFeedback" class="note">{{ revokeFeedback }}</span>
        </div>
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

.revoke-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-top: 4px;
}

.danger-btn {
  color: var(--red);
}
</style>
