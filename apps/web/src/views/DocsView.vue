<script setup lang="ts">
import { computed, ref } from "vue";
import { Check, Copy } from "lucide-vue-next";

const activeSection = ref("quickstart");
const copiedId = ref("");

const baseUrl = computed(() => {
  if (typeof window !== "undefined" && window.location?.origin) return window.location.origin;
  return "http://127.0.0.1:38787";
});

const sections = [
  { id: "quickstart", label: "快速上手" },
  { id: "collab", label: "同屏协作与人工干预" },
  { id: "tabs", label: "右键新标签页与固定" },
  { id: "api", label: "上游接口与示例" },
  { id: "shares", label: "分享链接与回调" },
  { id: "env", label: "环境变量与保护" },
];

const examples = computed(() => [
  {
    id: "health",
    title: "1. 探测服务与能力",
    desc: "上游接入前先查看版本、认证模式和可用端点。",
    cmd: `curl -s ${baseUrl.value}/api/v1/health\ncurl -s ${baseUrl.value}/api/v1/agent-card`,
  },
  {
    id: "session",
    title: "2. 创建会话并让网页跟随切换",
    desc: "设置 focus: true 后，未固定（不带 ?pin=1）且开启跟随切换的窗口会自动跳转。",
    cmd: `curl -s -X POST ${baseUrl.value}/api/v1/sessions \\\n  -H 'content-type: application/json' \\\n  -d '{"title":"修复登录报错","focus":true}'`,
  },
  {
    id: "type",
    title: "3. 模拟逐字输入到输入框",
    desc: "服务端按 delayMs 与 chunkSize 逐段推送，浏览器输入框会实时显示。",
    cmd: `curl -s -X POST ${baseUrl.value}/api/v1/sessions/<SESSION_ID>/composer/type \\\n  -H 'content-type: application/json' \\\n  -d '{"text":"请排查登录超时问题并给出修复方案","delayMs":30,"chunkSize":2}'`,
  },
  {
    id: "send",
    title: "4. 触发发送（支持幂等与回调）",
    desc: "相同 idempotencyKey 重试不会重复执行；可传入 externalRef 与 callbackUrl。",
    cmd: `curl -s -X POST ${baseUrl.value}/api/v1/sessions/<SESSION_ID>/composer/send \\\n  -H 'content-type: application/json' \\\n  -d '{"idempotencyKey":"req-001","externalRef":"ticket-42","includeWorkspaceDiff":false}'`,
  },
  {
    id: "events",
    title: "5. 订阅执行事件流（SSE）",
    desc: "实时接收状态变更、输出增量、工具调用、计划生成和产物链接。",
    cmd: `curl -N ${baseUrl.value}/api/v1/runs/<RUN_ID>/events`,
  },
  {
    id: "approve",
    title: "6. 审批计划或取消任务",
    desc: "计划模式下任务完成后进入 input_required，审批后继续执行。",
    cmd: `# 审批并执行计划\ncurl -s -X POST ${baseUrl.value}/api/v1/runs/<RUN_ID>/approve\n\n# 取消运行中的任务\ncurl -s -X POST ${baseUrl.value}/api/v1/runs/<RUN_ID>/cancel`,
  },
  {
    id: "revoke",
    title: "7. 管理与撤销分享链接",
    desc: "任务完成后会自动为日志、Diff、计划、结论生成只读快照链接，随时可单条或全部撤销。",
    cmd: `# 查看任务详情与所有链接\ncurl -s ${baseUrl.value}/api/v1/runs/<RUN_ID>\n\n# 撤销单个产物的分享链接\ncurl -s -X DELETE ${baseUrl.value}/api/v1/artifacts/<ARTIFACT_ID>/share\n\n# 一键撤销全部\ncurl -s -X POST ${baseUrl.value}/api/v1/shares/revoke-all`,
  },
]);

const endpoints = [
  { method: "GET", path: "/api/v1/health", desc: "健康检查与令牌/白名单状态" },
  { method: "GET", path: "/api/v1/agent-card", desc: "返回代理能力与接口清单" },
  { method: "GET / PUT", path: "/api/v1/collab-config", desc: "读取或更新协作与分享默认设置" },
  { method: "POST", path: "/api/v1/sessions", desc: "创建会话（支持 focus 自动聚焦）" },
  { method: "POST", path: "/api/v1/sessions/:id/focus", desc: "通知前台切换至指定会话" },
  { method: "GET / PATCH", path: "/api/v1/sessions/:id/composer", desc: "读写共享输入舱草稿与模式" },
  { method: "POST", path: "/api/v1/sessions/:id/composer/append", desc: "追加文本（支持 seq 去重保序）" },
  { method: "POST", path: "/api/v1/sessions/:id/composer/type", desc: "服务端节奏逐字输入" },
  { method: "POST", path: "/api/v1/sessions/:id/composer/clear", desc: "清空草稿" },
  { method: "POST", path: "/api/v1/sessions/:id/composer/send", desc: "发送当前草稿并启动任务" },
  { method: "GET", path: "/api/v1/runs", desc: "按会话、状态或 externalRef 查询任务列表" },
  { method: "GET", path: "/api/v1/runs/:runId", desc: "查看任务详情、产物和分享链接" },
  { method: "GET", path: "/api/v1/runs/:runId/events", desc: "SSE 事件流（支持 Last-Event-ID 断线续传）" },
  { method: "POST", path: "/api/v1/runs/:runId/approve", desc: "审批并执行待确认计划" },
  { method: "POST", path: "/api/v1/runs/:runId/cancel", desc: "取消运行中任务" },
  { method: "POST / DELETE", path: "/api/v1/artifacts/:id/share", desc: "生成或撤销单条分享链接" },
  { method: "POST", path: "/api/v1/shares/revoke-all", desc: "一键撤销所有分享链接" },
  { method: "POST", path: "/api/v1/webhooks/test", desc: "向回调地址发送测试通知" },
  { method: "GET", path: "/api/public/share/:token", desc: "只读获取脱敏快照 JSON（供 /s/:token 使用）" },
  { method: "WS", path: "/ws/shell", desc: "常驻推送会话创建、聚焦、输入同步与任务状态" },
];

const envRows = [
  { name: "OH_MY_CURSOR_API_TOKEN", desc: "可选。设置后，外部调用 /api/v1/* 需携带 Authorization: Bearer <令牌>；本机同源浏览器访问仍正常使用。" },
  { name: "OH_MY_CURSOR_CALLBACK_ALLOWLIST", desc: "可选。逗号分隔的允许回调域名或来源地址（如 hooks.example.com）；未配置时不会发出任何回调请求。" },
  { name: "OH_MY_CURSOR_WEBHOOK_SECRET", desc: "可选。为回调请求添加 X-OMC-Signature（HMAC-SHA256）签名，便于下游校验来源。" },
  { name: "OH_MY_CURSOR_HOME", desc: "可选。修改本机数据存放目录（默认 ~/.oh-my-cursor）。" },
];

async function copyCode(id: string, text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  copiedId.value = id;
  window.setTimeout(() => {
    if (copiedId.value === id) copiedId.value = "";
  }, 1600);
}

function jumpTo(id: string): void {
  activeSection.value = id;
  const el = document.getElementById(`doc-${id}`);
  el?.scrollIntoView({ behavior: "smooth", block: "start" });
}
</script>

<template>
  <div class="docs-page" data-testid="docs-page">
    <div class="docs-shell">
      <aside class="docs-toc" aria-label="文档目录">
        <p class="toc-title">目录</p>
        <button
          v-for="section in sections"
          :key="section.id"
          type="button"
          class="toc-link"
          :class="{ active: activeSection === section.id }"
          @click="jumpTo(section.id)"
        >
          {{ section.label }}
        </button>
      </aside>

      <article class="docs-body">
        <header class="docs-head">
          <h1>oh-my-cursor 3.0.0 使用文档</h1>
          <p class="lead">
            面向本机使用与上下游系统对接的操作说明。当前页面可直接复制命令，修改默认选项请前往
            <router-link class="inline-link" to="/settings">设置 → 上下游协作与分享</router-link>。
          </p>
        </header>

        <section id="doc-quickstart" class="doc-section">
          <h2>快速上手</h2>
          <ol class="step-list">
            <li>在「设置」中选好编码代理（默认 grok build）、配置本机仓库根目录与密钥（或第三方推理）。</li>
            <li>在对话页直接输入任务，或使用 <code>Shift + Tab</code> 切换模式（智能体 / 计划 / 提问 / 审查 / 目标 / 调试）。</li>
            <li>一轮任务完成后，对话底部会出现「查看本次结论与分享链接 →」，点开即可查看任务结论、Diff、计划与日志快照。</li>
            <li>如需接入上游自动化脚本或下游通知，在「设置 → 上下游协作与分享」中确认默认选项后即可调用下方 <code>/api/v1</code> 接口。</li>
          </ol>
          <div class="defaults-grid">
            <div class="default-item">
              <span class="default-label">跟随上游切换会话</span>
              <strong>默认开启</strong>
            </div>
            <div class="default-item">
              <span class="default-label">任务结束自动生成分享链接</span>
              <strong>默认开启</strong>
            </div>
            <div class="default-item">
              <span class="default-label">分享链接有效期</span>
              <strong>默认永久</strong>
            </div>
            <div class="default-item">
              <span class="default-label">快照保留数量</span>
              <strong>默认最近 200 个任务</strong>
            </div>
          </div>
        </section>

        <section id="doc-collab" class="doc-section">
          <h2>同屏协作与人工干预</h2>
          <ul class="bullet-list">
            <li><strong>实时同步输入</strong>：上游调用逐字输入或追加接口时，输入框会出现「API 正在输入…」提示并逐字显示。</li>
            <li><strong>人工优先保护</strong>：你在输入框打字后的 2 秒内，上游不带强制参数时无法覆盖你的草稿（返回 409）。</li>
            <li><strong>输入法防打断</strong>：使用中文拼音等输入法选词期间，远端更新会先暂存，选词完成后再应用。</li>
            <li><strong>随时接管或停止</strong>：你可以随时直接修改上游写入的草稿后再发送；运行中点「停止」或按 <code>Esc</code>，结论页会记录取消方为人工。</li>
            <li><strong>多标签页与离线</strong>：浏览器自身发出的同步不会重复回写当前标签页；即使临时关掉网页，后台任务和接口调用仍会继续完成。</li>
          </ul>
        </section>

        <section id="doc-tabs" class="doc-section">
          <h2>右键新标签页与固定</h2>
          <ul class="bullet-list">
            <li>在左侧<strong>任意会话</strong>上右键，可选择「在新标签页打开会话 / Diff / 日志 / 计划」或「复制会话链接」。</li>
            <li>在顶栏导航（<strong>额度 / Diff / 计划 / 终端 / 日志</strong>）、侧栏「设置」和「任务结论」链接上右键，均可直接在新标签页打开或复制链接。</li>
            <li>同时支持浏览器原生的中键点击和 <code>Ctrl / Cmd + 点击</code>。</li>
            <li>通过右键新打开的标签页会自动带上 <code>?pin=1</code>，上游请求切换会话时<strong>不会</strong>打断这个标签页，顶部只会出现一条可手动跳转的提示条。</li>
          </ul>
        </section>

        <section id="doc-api" class="doc-section">
          <h2>上游接口与示例</h2>
          <p class="note">
            当前服务地址：<code>{{ baseUrl }}</code>。若已设置 <code>OH_MY_CURSOR_API_TOKEN</code>，请为每条命令加上
            <code>-H "Authorization: Bearer &lt;你的令牌&gt;"</code>。
          </p>

          <div v-for="item in examples" :key="item.id" class="code-card">
            <div class="code-head">
              <div>
                <strong>{{ item.title }}</strong>
                <p class="code-desc">{{ item.desc }}</p>
              </div>
              <button type="button" class="copy-btn" @click="copyCode(item.id, item.cmd)">
                <Check v-if="copiedId === item.id" :size="13" aria-hidden="true" />
                <Copy v-else :size="13" aria-hidden="true" />
                <span>{{ copiedId === item.id ? "已复制" : "复制" }}</span>
              </button>
            </div>
            <pre><code>{{ item.cmd }}</code></pre>
          </div>

          <h3>完整接口速查</h3>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>方法</th>
                  <th>路径</th>
                  <th>说明</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in endpoints" :key="row.path">
                  <td class="mono method">{{ row.method }}</td>
                  <td class="mono">{{ row.path }}</td>
                  <td>{{ row.desc }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section id="doc-shares" class="doc-section">
          <h2>分享链接与回调</h2>
          <ul class="bullet-list">
            <li>每次任务结束后，系统会为日志、Diff、计划（若有）和结论保存只读快照。保存前会先移除已知密钥及常见凭证格式，单个快照上限 2MB（超限会标记为「已截断」）。</li>
            <li>分享链接路径为 <code>/s/&lt;token&gt;</code>，页面仅展示只读内容，不带侧栏和输入框，也无法触发任何操作。</li>
            <li>如需通过局域网或反向代理对外分享，请在「设置 → 对外链接前缀」填写实际访问前缀。</li>
            <li>链接撤销后立刻返回 404；你也可以在「设置」里点击「一键撤销所有分享链接」。</li>
            <li>默认 Diff 快照只包含本次会话产生的改动；若上游发送时传入 <code>includeWorkspaceDiff: true</code>，会同时附带工作区差异并标明来源。</li>
          </ul>
        </section>

        <section id="doc-env" class="doc-section">
          <h2>环境变量与保护</h2>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>变量名</th>
                  <th>说明</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="item in envRows" :key="item.name">
                  <td class="mono">{{ item.name }}</td>
                  <td>{{ item.desc }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p class="note">
            提示：所有快照虽已自动脱敏，对外分享前仍请留意业务敏感信息。仓库根目录也提供
            <code>.env.example</code> 和 <code>docs/3.0.0-guide.md</code> 供查阅。
          </p>
        </section>
      </article>
    </div>
  </div>
</template>

<style scoped>
.docs-page {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.docs-shell {
  max-width: 1080px;
  margin: 0 auto;
  padding: 28px 24px 64px;
  display: grid;
  grid-template-columns: 180px minmax(0, 1fr);
  gap: 32px;
}

.docs-toc {
  position: sticky;
  top: 20px;
  align-self: start;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.toc-title {
  margin: 0 0 6px;
  padding: 0 10px;
  font-size: 11.5px;
  color: var(--text-muted);
  font-weight: 600;
}

.toc-link {
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 13px;
  text-align: left;
  padding: 6px 10px;
  cursor: pointer;
}

.toc-link:hover {
  background: var(--bg-hover);
  color: var(--text);
}

.toc-link.active {
  background: var(--bg-active);
  color: var(--text);
  font-weight: 500;
}

.docs-body {
  display: flex;
  flex-direction: column;
  gap: 32px;
  min-width: 0;
}

.docs-head h1 {
  margin: 0 0 8px;
  font-size: 22px;
  font-weight: 600;
}

.lead {
  margin: 0;
  color: var(--text-secondary);
  line-height: 1.65;
  font-size: 14px;
}

.doc-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-top: 22px;
  border-top: 1px solid var(--bg-divider);
  scroll-margin-top: 20px;
}

h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

h3 {
  margin: 10px 0 0;
  font-size: 14px;
  font-weight: 600;
}

.step-list,
.bullet-list {
  margin: 0;
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  color: var(--text-secondary);
  line-height: 1.6;
  font-size: 13.5px;
}

.step-list strong,
.bullet-list strong {
  color: var(--text);
}

.defaults-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
  gap: 10px;
  margin-top: 4px;
}

.default-item {
  border: 1px solid var(--bg-divider);
  border-radius: 8px;
  background: var(--bg-elevated);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.default-label {
  font-size: 12px;
  color: var(--text-muted);
}

.default-item strong {
  font-size: 13.5px;
  color: var(--text);
}

.code-card {
  border: 1px solid var(--bg-divider);
  border-radius: 10px;
  background: var(--bg-elevated);
  overflow: hidden;
}

.code-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px 10px;
  border-bottom: 1px solid var(--bg-divider);
}

.code-head strong {
  font-size: 13.5px;
  color: var(--text);
}

.code-desc {
  margin: 3px 0 0;
  font-size: 12px;
  color: var(--text-muted);
}

.copy-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: 1px solid var(--bg-divider-strong);
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  padding: 4px 9px;
  cursor: pointer;
}

.copy-btn:hover {
  background: var(--bg-hover);
  color: var(--text);
}

pre {
  margin: 0;
  padding: 12px 14px;
  overflow-x: auto;
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--text);
  background: var(--bg-main);
}

code {
  font-family: var(--font-mono);
  font-size: 0.92em;
}

.table-wrap {
  overflow-x: auto;
  border: 1px solid var(--bg-divider);
  border-radius: 9px;
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

th,
td {
  text-align: left;
  padding: 9px 12px;
  border-bottom: 1px solid var(--bg-divider);
  color: var(--text-secondary);
  vertical-align: top;
}

tr:last-child td {
  border-bottom: 0;
}

th {
  color: var(--text-muted);
  font-weight: 500;
  background: var(--bg-elevated);
}

.mono {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text);
  white-space: nowrap;
}

.method {
  color: var(--accent);
}

.note {
  margin: 0;
  font-size: 13px;
  color: var(--text-muted);
  line-height: 1.6;
}

.inline-link {
  color: var(--accent);
  text-decoration: none;
}

.inline-link:hover {
  text-decoration: underline;
}

@media (max-width: 780px) {
  .docs-shell {
    grid-template-columns: 1fr;
    gap: 18px;
  }

  .docs-toc {
    position: static;
    flex-direction: row;
    flex-wrap: wrap;
  }

  .toc-title {
    width: 100%;
  }
}
</style>
