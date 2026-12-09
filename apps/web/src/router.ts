import { createRouter, createWebHistory } from "vue-router";
import ChatView from "./views/ChatView.vue";
import GrokConfigView from "./views/GrokConfigView.vue";
import DiffView from "./views/DiffView.vue";
import LogsView from "./views/LogsView.vue";
import PlansView from "./views/PlansView.vue";
import QuotasView from "./views/QuotasView.vue";
import SettingsView from "./views/SettingsView.vue";
import TerminalView from "./views/TerminalView.vue";

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", name: "chat", component: ChatView },
    { path: "/logs", name: "logs", component: LogsView },
    { path: "/logs/:id", name: "log", component: LogsView },
    { path: "/diff", name: "diff", component: DiffView },
    { path: "/diff/:id", name: "diff-session", component: DiffView },
    { path: "/grok-config", name: "grok-config", component: GrokConfigView },
    { path: "/plans", name: "plans", component: PlansView },
    { path: "/plans/:id", name: "plan", component: PlansView },
    { path: "/quotas", name: "quotas", component: QuotasView },
    { path: "/terminal", name: "terminal", component: TerminalView },
    { path: "/settings", name: "settings", component: SettingsView },
  ],
});
