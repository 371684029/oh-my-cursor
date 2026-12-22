import { createRouter, createWebHistory } from "vue-router";
import ChatView from "./views/ChatView.vue";

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", name: "chat", component: ChatView },
    { path: "/sessions/:id", name: "session", component: ChatView },
    { path: "/runs/:runId", name: "run", component: () => import("./views/RunView.vue") },
    { path: "/s/:token", name: "share", component: () => import("./views/ShareView.vue") },
    { path: "/logs", name: "logs", component: () => import("./views/LogsView.vue") },
    { path: "/logs/:id", name: "log", component: () => import("./views/LogsView.vue") },
    { path: "/diff", name: "diff", component: () => import("./views/DiffView.vue") },
    { path: "/diff/:id", name: "diff-session", component: () => import("./views/DiffView.vue") },
    { path: "/grok-config", name: "grok-config", component: () => import("./views/GrokConfigView.vue") },
    { path: "/plans", name: "plans", component: () => import("./views/PlansView.vue") },
    { path: "/plans/:id", name: "plan", component: () => import("./views/PlansView.vue") },
    { path: "/quotas", name: "quotas", component: () => import("./views/QuotasView.vue") },
    { path: "/terminal", name: "terminal", component: () => import("./views/TerminalView.vue") },
    { path: "/docs", name: "docs", component: () => import("./views/DocsView.vue") },
    { path: "/settings", name: "settings", component: () => import("./views/SettingsView.vue") },
  ],
});
