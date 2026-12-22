<script setup lang="ts">
import { onMounted, onUnmounted } from "vue";
import { closeContextMenu, contextMenuState } from "../composables/useContextMenu";

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") closeContextMenu();
}

function onPointerDown(event: MouseEvent): void {
  if (!contextMenuState.open) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest("[data-testid='app-context-menu']")) return;
  closeContextMenu();
}

function selectItem(action: () => void): void {
  closeContextMenu();
  action();
}

onMounted(() => {
  window.addEventListener("keydown", onKeydown);
  window.addEventListener("mousedown", onPointerDown);
  window.addEventListener("scroll", closeContextMenu, true);
  window.addEventListener("resize", closeContextMenu);
});

onUnmounted(() => {
  window.removeEventListener("keydown", onKeydown);
  window.removeEventListener("mousedown", onPointerDown);
  window.removeEventListener("scroll", closeContextMenu, true);
  window.removeEventListener("resize", closeContextMenu);
});
</script>

<template>
  <Teleport to="body">
    <div
      v-if="contextMenuState.open"
      class="ctx-menu"
      role="menu"
      data-testid="app-context-menu"
      :style="{ left: `${contextMenuState.x}px`, top: `${contextMenuState.y}px` }"
      @contextmenu.prevent
    >
      <button
        v-for="item in contextMenuState.items"
        :key="item.id"
        type="button"
        role="menuitem"
        class="ctx-item"
        :class="{ danger: item.danger }"
        :data-href="item.href"
        @click="selectItem(item.onSelect)"
      >
        {{ item.label }}
      </button>
    </div>
  </Teleport>
</template>

<style scoped>
.ctx-menu {
  position: fixed;
  z-index: 120;
  min-width: 196px;
  padding: 5px;
  border-radius: 9px;
  border: 1px solid var(--bg-divider-strong);
  background: var(--bg-elevated);
  box-shadow: 0 18px 46px rgba(0, 0, 0, 0.54);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ctx-item {
  width: 100%;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text);
  font-size: 12.5px;
  line-height: 1.4;
  text-align: left;
  padding: 7px 10px;
  cursor: pointer;
}

.ctx-item:hover {
  background: var(--bg-hover);
}

.ctx-item.danger {
  color: var(--red);
}
</style>
