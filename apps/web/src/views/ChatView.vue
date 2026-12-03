<script setup lang="ts">
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import Composer from "../components/Composer.vue";
import MessageList from "../components/MessageList.vue";
import SettingsDialog from "../components/SettingsDialog.vue";
import TopBar from "../components/TopBar.vue";
import { useSessionStore } from "../stores/session";

const store = useSessionStore();
const router = useRouter();
const draft = ref("");
const blocks = computed(() => store.session?.blocks ?? []);
const markdown = computed(() => store.session?.status !== "running");

async function submit(text: string) {
  await store.send(text);
  if (!store.composerError) draft.value = "";
}

function newChat() {
  store.newChat();
  draft.value = "";
}
</script>

<template>
  <div class="shell">
    <TopBar
      mode="chat"
      :title="store.title"
      :connection="store.connectionLabel"
      :new-disabled="store.running"
      @new-chat="newChat"
      @open-logs="router.push('/logs')"
      @open-settings="store.settingsOpen = true"
    />
    <MessageList :blocks="blocks" :running="store.running" :markdown="markdown" />
    <Composer
      v-model="draft"
      :locked="store.oneShotLocked"
      :running="store.running"
      :sending="store.sending"
      :error="store.composerError"
      @send="submit"
      @stop="store.stop()"
    />
    <SettingsDialog
      :open="store.settingsOpen"
      :workspace-root="store.workspaceRoot"
      :model="store.model"
      :error="store.settingsError"
      @close="store.settingsOpen = false"
      @save="(workspace, model) => store.saveConfig(workspace, model)"
    />
  </div>
</template>
