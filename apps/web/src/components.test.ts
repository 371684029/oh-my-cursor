// @vitest-environment happy-dom
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DiffBranchResponse, ViewItem } from "@oh-my-cursor/protocol";
import ChatComposer from "./components/chat/ChatComposer.vue";
import ChatMessageItem from "./components/chat/ChatMessageItem.vue";
import CommandPalette from "./components/CommandPalette.vue";
import DiffView from "./views/DiffView.vue";
import { useSessionStore } from "./stores/session";

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/", component: { template: "<div />" } },
      { path: "/diff/:id?", component: DiffView },
      { path: "/quotas", component: { template: "<div />" } },
      { path: "/terminal", component: { template: "<div />" } },
      { path: "/plans", component: { template: "<div />" } },
      { path: "/logs", component: { template: "<div />" } },
      { path: "/settings", component: { template: "<div />" } },
    ],
  });
}

describe("web component interactions", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.restoreAllMocks();
  });

  it("ChatComposer cycles mode on Shift+Tab and allows empty submit only in review mode", async () => {
    const wrapper = mount(ChatComposer, {
      props: {
        modelValue: "",
        mode: "agent",
        busy: false,
        pending: [],
        mentions: [],
        notice: "",
        othersRunning: 0,
        usageLine: "",
        usagePercent: null,
      },
    });

    const submitAgent = wrapper.find('button[type="submit"]');
    expect((submitAgent.element as HTMLButtonElement).disabled).toBe(true);

    await wrapper.find("textarea").trigger("keydown", { key: "Tab", shiftKey: true });
    expect(wrapper.emitted("update:mode")?.[0]).toEqual(["plan"]);

    await wrapper.setProps({ mode: "review" });
    const submitReview = wrapper.find('button[type="submit"]');
    expect((submitReview.element as HTMLButtonElement).disabled).toBe(false);
  });

  it("ChatMessageItem toggles tool step details and copies fenced markdown code", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const item: ViewItem = {
      id: "assistant-1",
      role: "assistant",
      text: "```ts\nconst answer = 42;\n```",
      attachments: [],
      tools: [
        {
          id: "tool-1",
          name: "读取文件",
          args: { path: "README.md" },
          output: "ok",
          status: "done",
        },
      ],
      files: [],
    };

    const wrapper = mount(ChatMessageItem, {
      props: {
        item,
        expandedTools: new Set<string>(),
        planHref: "",
      },
      global: {
        stubs: { RouterLink: true },
      },
    });

    const toolBtn = wrapper.find('[data-testid="tool-step"]');
    expect(toolBtn.attributes("aria-expanded")).toBe("false");
    expect(wrapper.find(".tool-detail").exists()).toBe(false);

    await toolBtn.trigger("click");
    expect(wrapper.emitted("toggleTool")?.[0]).toEqual(["tool-1"]);

    await wrapper.setProps({ expandedTools: new Set(["tool-1"]) });
    expect(wrapper.find(".tool-detail").exists()).toBe(true);
    expect(wrapper.find(".tool-out").text()).toContain("ok");

    const copyBtn = wrapper.find("[data-copy-code]");
    expect(copyBtn.exists()).toBe(true);
    await copyBtn.trigger("click");
    await flushPromises();
    expect(writeText).toHaveBeenCalledWith("const answer = 42;\n");
    expect(copyBtn.text()).toBe("已复制");
  });

  it("DiffView groups staged/unstaged files and opens discard confirmation dialog", async () => {
    const diffPayload: DiffBranchResponse = {
      baseLabel: "工作区 vs HEAD",
      files: [],
      staged: [
        {
          path: "src/staged.ts",
          op: "modify",
          section: "staged",
          added: 2,
          removed: 1,
          lines: [
            { kind: "ctx", text: "export const a = 1;", oldLine: 1, newLine: 1 },
            { kind: "add", text: "export const b = 2;", newLine: 2 },
          ],
        },
      ],
      unstaged: [
        {
          path: "src/unstaged.ts",
          op: "modify",
          section: "unstaged",
          added: 1,
          removed: 0,
          lines: [{ kind: "add", text: "console.log('hi');", newLine: 1 }],
        },
      ],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/diff/branch")) {
        return new Response(JSON.stringify(diffPayload), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.includes("/api/sessions")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const router = makeRouter();
    await router.push("/diff");
    await router.isReady();

    const wrapper = mount(DiffView, {
      global: { plugins: [router] },
    });
    await flushPromises();

    expect(wrapper.find('[data-testid="diff-split"]').exists()).toBe(true);
    expect(wrapper.text()).toContain("已暂存（1）");
    expect(wrapper.text()).toContain("未暂存（1）");
    expect(wrapper.text()).toContain("src/staged.ts");
    expect(wrapper.text()).toContain("src/unstaged.ts");

    const discardBtn = wrapper.find('button[aria-label="撤销 src/unstaged.ts"]');
    expect(discardBtn.exists()).toBe(true);
    await discardBtn.trigger("click");

    const dialog = wrapper.find('[role="dialog"][aria-label="确认撤销改动"]');
    expect(dialog.exists()).toBe(true);
    expect(dialog.text()).toContain("src/unstaged.ts");

    await dialog.find("button.ghost").trigger("click");
    expect(wrapper.find('[role="dialog"][aria-label="确认撤销改动"]').exists()).toBe(false);
  });

  it("DiffView renders distinct empty states for unconfigured, invalid, and non-git workspaces", async () => {
    const cases: Array<{ payload: DiffBranchResponse; testId: string; heading: string; linkHref: string }> = [
      {
        payload: { status: "unconfigured", baseLabel: "未选择工作区", files: [], error: "尚未配置仓库路径" },
        testId: "diff-state-unconfigured",
        heading: "尚未选择工作区",
        linkHref: "/settings",
      },
      {
        payload: { status: "invalid", baseLabel: "仓库路径无效", files: [], error: "仓库路径不存在或无法访问：/nope" },
        testId: "diff-state-invalid",
        heading: "仓库路径无法访问",
        linkHref: "/settings",
      },
      {
        payload: { status: "not_git", baseLabel: "当前目录不是 Git 仓库", files: [], error: "当前目录不是 Git 仓库" },
        testId: "diff-state-not-git",
        heading: "当前目录不是 Git 仓库",
        linkHref: "/terminal",
      },
    ];

    for (const item of cases) {
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/diff/branch")) {
          return new Response(JSON.stringify(item.payload), { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      });
      vi.stubGlobal("fetch", fetchMock);

      const router = makeRouter();
      await router.push("/diff");
      await router.isReady();
      const wrapper = mount(DiffView, { global: { plugins: [router] } });
      await flushPromises();

      const card = wrapper.find(`[data-testid="${item.testId}"]`);
      expect(card.exists()).toBe(true);
      expect(card.text()).toContain(item.heading);
      expect(card.find(`a[href="${item.linkHref}"]`).exists()).toBe(true);
      expect(wrapper.find(".notice").exists()).toBe(false);
    }
  });

  it("CommandPalette filters items and navigates with ArrowDown + Enter", async () => {
    const router = makeRouter();
    await router.push("/");
    await router.isReady();

    const sessionStore = useSessionStore();
    sessionStore.sessions = [
      {
        id: "s-1",
        title: "修复端口默认值",
        cwd: "/tmp/repo",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        status: "idle",
      },
    ];

    const wrapper = mount(CommandPalette, {
      props: {
        open: false,
        sidebarCollapsed: false,
      },
      global: {
        plugins: [router],
      },
    });

    await wrapper.setProps({ open: true });
    await flushPromises();

    const input = wrapper.find('[data-testid="palette-input"]');
    expect(input.exists()).toBe(true);

    await input.setValue("切换");
    await flushPromises();

    const options = wrapper.findAll('[role="option"]');
    expect(options.length).toBeGreaterThanOrEqual(2);
    expect(options[0]?.attributes("aria-selected")).toBe("true");

    const dialog = wrapper.find('[role="dialog"]');
    await dialog.trigger("keydown", { key: "ArrowDown" });
    expect(wrapper.findAll('[role="option"]')[1]?.attributes("aria-selected")).toBe("true");

    await dialog.trigger("keydown", { key: "Enter" });
    await flushPromises();

    expect(wrapper.emitted("close")).toBeTruthy();
    expect(sessionStore.mode).toBe("plan");
  });
});
