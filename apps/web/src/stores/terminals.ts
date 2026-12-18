import { ref } from "vue";
import { defineStore } from "pinia";

export const useTerminalStore = defineStore("terminals", () => {
  const busyCount = ref(0);

  function setBusyCount(count: number): void {
    busyCount.value = count;
  }

  return { busyCount, setBusyCount };
});
