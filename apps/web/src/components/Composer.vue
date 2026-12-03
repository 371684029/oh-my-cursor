<script setup lang="ts">
import { messages } from "@oh-my-cursor/protocol";
import { ArrowUp, Square } from "lucide-vue-next";

const props = defineProps<{
  locked: boolean;
  running: boolean;
  sending: boolean;
  error: string;
}>();

const emit = defineEmits<{
  send: [text: string];
  stop: [];
}>();

const text = defineModel<string>({ required: true });

function submit() {
  if (props.locked || props.running || props.sending) return;
  emit("send", text.value);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    submit();
  }
}
</script>

<template>
  <footer class="composer">
    <div class="composer-inner">
      <div class="composer-box">
        <textarea
          v-model="text"
          rows="3"
          data-testid="composer-input"
          placeholder="描述你想做的事"
          :disabled="locked || running || sending"
          @keydown="onKeydown"
        />
        <button
          v-if="running"
          class="ghost-button"
          type="button"
          data-testid="stop-button"
          @click="emit('stop')"
        >
          <Square :size="14" />
          停止
        </button>
        <button
          v-else
          class="primary-button"
          type="button"
          data-testid="send-button"
          :disabled="locked || sending || !text.trim()"
          @click="submit"
        >
          <ArrowUp :size="14" />
          发送
        </button>
      </div>
      <p class="hint" data-testid="composer-hint">
        {{ error || (locked && !running ? messages.oneShot : "") }}
      </p>
    </div>
  </footer>
</template>
