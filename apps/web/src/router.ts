import { createRouter, createWebHistory } from "vue-router";
import ChatView from "./views/ChatView.vue";
import GrokConfigView from "./views/GrokConfigView.vue";
import LogsView from "./views/LogsView.vue";

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", name: "chat", component: ChatView },
    { path: "/logs", name: "logs", component: LogsView },
    { path: "/logs/:id", name: "log", component: LogsView },
    { path: "/grok-config", name: "grok-config", component: GrokConfigView },
  ],
});
