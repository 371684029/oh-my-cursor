import { createRouter, createWebHistory } from "vue-router";
import ChatView from "./views/ChatView.vue";
import LogsView from "./views/LogsView.vue";

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", component: ChatView },
    { path: "/logs", component: LogsView },
  ],
});
