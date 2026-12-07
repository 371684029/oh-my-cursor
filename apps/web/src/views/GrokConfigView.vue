<script setup lang="ts">
import { onMounted, ref } from "vue";
import { ApiError, getGrokConfig, putGrokConfig } from "../api";

const path = ref("");
const content = ref("");
const notice = ref("");
const error = ref("");

async function load(): Promise<void> {
  const grok = await getGrokConfig();
  path.value = grok.path;
  content.value = grok.content;
}

onMounted(() => {
  void load();
});

async function save(): Promise<void> {
  notice.value = "";
  error.value = "";
  try {
    const saved = await putGrokConfig(content.value);
    path.value = saved.path;
    content.value = saved.content;
    notice.value = "已保存。命令行 grok 会在下次启动时读取。";
  } catch (caught) {
    error.value = caught instanceof ApiError ? caught.message : "保存失败";
  }
}
</script>

<template>
  <div class="page">
    <header class="head">
      <h1>grok 配置</h1>
      <p class="note">
        编辑本机 <code>config.toml</code>。在「设置」里改第三方地址/密钥并保存时，会自动更新
        <code># >>> oh-my-cursor begin</code> 标记段；此页可改其余内容。
      </p>
      <p class="path mono">{{ path || "~/.grok/config.toml" }}</p>
    </header>
    <textarea v-model="content" class="editor" rows="24" spellcheck="false" />
    <p v-if="notice" class="ok">{{ notice }}</p>
    <p v-if="error" class="err">{{ error }}</p>
    <div class="actions">
      <button type="button" class="ghost" @click="load()">重新加载</button>
      <button type="button" class="send" @click="save()">保存</button>
    </div>
  </div>
</template>

<style scoped>
.page {
  max-width: 920px;
  margin: 0 auto;
  padding: 24px 20px 40px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.head h1 {
  margin: 0 0 8px;
  font-size: 18px;
}

.note {
  margin: 0;
  color: var(--text-secondary);
  line-height: 1.5;
}

.path {
  margin: 0;
  color: var(--text-muted);
  font-size: 12px;
}

.editor {
  width: 100%;
  min-height: 420px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 13px;
  line-height: 1.45;
  background: var(--bg-main);
  border: 1px solid var(--bg-divider);
  border-radius: 10px;
  padding: 12px;
  color: var(--text);
  resize: vertical;
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.ok {
  margin: 0;
  color: #7fc99a;
}

.err {
  margin: 0;
  color: #d98a8a;
}

code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.92em;
}
</style>