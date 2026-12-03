<script setup lang="ts">
import { ScrollText, Settings, SquarePen } from "lucide-vue-next";

defineProps<{
  mode: "chat" | "logs";
  title: string;
  connection: string;
  newDisabled?: boolean;
}>();

const emit = defineEmits<{
  newChat: [];
  openLogs: [];
  openSettings: [];
  back: [];
}>();
</script>

<template>
  <header class="topbar">
    <button
      v-if="mode === 'chat'"
      class="nav-button"
      type="button"
      data-testid="new-chat"
      :disabled="newDisabled"
      @click="emit('newChat')"
    >
      <SquarePen :size="15" />
      新对话
    </button>
    <button v-else class="nav-button" type="button" data-testid="back-chat" @click="emit('back')">
      返回对话
    </button>
    <h1>{{ mode === "logs" ? "日志" : title }}</h1>
    <button
      v-if="mode === 'chat'"
      class="nav-button"
      type="button"
      data-testid="open-logs"
      @click="emit('openLogs')"
    >
      <ScrollText :size="15" />
      日志
    </button>
    <button class="nav-button" type="button" data-testid="open-settings" @click="emit('openSettings')">
      <Settings :size="15" />
      设置
    </button>
    <span class="status-pill" data-testid="connection-status">{{ connection }}</span>
  </header>
</template>
