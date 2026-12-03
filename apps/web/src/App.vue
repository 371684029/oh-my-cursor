<script setup lang="ts">
import { onMounted, onUnmounted } from "vue";
import { useSessionStore } from "./stores/session";

const store = useSessionStore();
let timer = 0;

onMounted(() => {
  void store.boot();
  timer = window.setInterval(() => {
    void store.refreshHealth();
  }, 4000);
});

onUnmounted(() => window.clearInterval(timer));
</script>

<template>
  <router-view />
</template>
