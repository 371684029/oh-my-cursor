# oh-my-cursor

本机自托管的中文对话壳。浏览器里是深色对话页，没有编辑器。左侧可以点开以前的对话。网关只听 `127.0.0.1`，用 Agent Client Protocol 启动本机编码代理。

![1.2.0 对话](./docs/screenshot_1_2_welcome.png)

| Diff | 终端 | 日志 |
|:---:|:---:|:---:|
| ![Diff](./docs/screenshot_1_2_diff.png) | ![终端](./docs/screenshot_1_2_terminal.png) | ![日志](./docs/screenshot_1_2_logs.png) |

**2.0.0**：编码内核改为 Agent Client Protocol 稳定 v1。设置里选择 Cursor、grok build、OpenCode、Claude 或 Codex，网关作为 Client 用 stdio 连接该代理。对话、计划、Diff 和终端页面保持原样。详见 [2.0.0 规划](./docs/2.0.0-planning.md)。

**1.2.0**：全站切换 Cursor 风格中性石墨深色视觉体系，重构静默顶栏与可折叠侧栏（`⌘B`），新增 `⌘K` 轻量命令面板、对话空态迎宾工作区、收敛式输入舱（模式下拉 + `Shift+Tab` + 圆形发送按钮）、工具执行单行时间线、Markdown 代码块一键复制，以及 Diff 左右双栏审阅与行号列。网关默认只听 `127.0.0.1:8787`，不再信任请求自带的 `X-Forwarded-*`。详见 [1.2.0 规划](./docs/1.2.0-planning.md)。

**1.1.0**：`/terminal` 升级为基于 `xterm.js` 与持久 Shell 的交互式 PTY 终端（支持 ANSI 彩色、目录/环境变量保持、窗口尺寸同步与无 PTY 时流式回退）；`/diff` 升级为可操作审阅工作台（已暂存/未暂存/未跟踪分组、单文件暂存/取消暂存/二次确认撤销、直接提交，以及选中 Diff 片段一键引用回对话定点返工）。

**1.0.0**：存储改为内存缓存 + 节流原子写盘 + 摘要索引，启动自动恢复残余运行态，新增本地 Host/Origin 校验、进程组清理、`/ws/terminal` 流式终端与中断、计划 `plan.created` 事件直链，并修复状态灯、计划编辑、日志/对话滚动与 Diff 展开等体验问题。

## 定位与边界

`oh-my-cursor` 定位为**本机桌面端自托管的 AI 编码 Agent 轻量控制面**（不做在线代码编辑器，零外部数据库依赖，服务单仓库本地研发闭环）。完整规范见 [开发规范与产品边界](./docs/development-guidelines.md)：

- **禁止区**：**不做远程访问与公网暴露**（含远程登录/鉴权体系），仅服务本机使用。
- **冻结区**：**移动端适配、日志模块、多仓库管理**维持现状冻结，不做增量功能扩展。
- **当前版本（2.0.0）**：**ACP 内核**。内置 Cursor（`agent acp`）、grok build（`grok agent stdio`）、OpenCode（`opencode acp`）、Claude（`claude-agent-acp`）、Codex（`codex-acp`）。详见 [2.0.0 规划](./docs/2.0.0-planning.md)。
- **后续专题探讨**：异步完成通知、仓库规范与可复用工作流模板。

**0.12.0**：顶栏右侧是新对话、日志、Diff、计划、终端和设置。侧栏是图标和软件名。计划页管理计划，终端页可以给同一个仓库开多个终端。

| 对话 | 多个终端 | 日志里的会话 id |
|:---:|:---:|:---:|
| ![对话](./docs/screenshot_0_12_chat.png) | ![终端](./docs/screenshot_0_12_terminals.png) | ![日志](./docs/screenshot_0_12_logs.png) |

**0.10.0 自测截图**（`pnpm dev` + fixture 命令行）：

| 侧栏与会话 | 双击重命名 | 用量与 Grok 窗口 |
|:---:|:---:|:---:|
| ![侧栏与对话](./docs/screenshot_0_10_chat_sidebar.png) | ![重命名](./docs/screenshot_0_10_rename_title.png) | ![用量行](./docs/screenshot_0_10_composer_usage.png) |

## 跑起来

需要 Node.js 20 或更高版本，以及 pnpm。默认代理是 grok build，命令是 `grok`。设置里可以改代理和可执行文件；`CURSOR_CLI_BIN` 仍会在命令留空时覆盖可执行文件。Cursor 需要 CLI 2026.03.11 及以后，才有 `agent acp`。

```bash
pnpm install
pnpm dev
```

`pnpm dev` 同时启动网页和网关。网关只听回环地址。要改网卡或主机名，同时设置 `HOST` 和 `OH_MY_CURSOR_ALLOWED_HOSTS`。请求里自带的 `X-Forwarded-*` 不会被当成可信反代。

- 网页：<http://127.0.0.1:5173>
- 网关：<http://127.0.0.1:8787>

没有密钥时，侧栏底部是「未配置密钥或第三方推理」。配好之后是「已连接」。多个会话可以同时跑。

```bash
pnpm test
pnpm typecheck
pnpm build
```

构建之后，网页和网关可以走同一个地址：

```bash
pnpm build
pnpm start
```

浏览器打开 <http://127.0.0.1:8787>。还没构建时，`pnpm start` 只提供接口。

## 密钥

在设置里填写 `CURSOR_API_KEY`（可选）。可以一次粘贴多条，用逗号或换行分开。页面、接口和日志只显示末四位。本机文件是 `keys.json`，权限 `0600`。

### 第三方推理（grok）

没有 Cursor 会员、想用自家 **API 地址 + 密钥** 时：打开设置 → **使用第三方推理**。保存后会：

1. 把配置写入 `~/.oh-my-cursor/provider.json`（密钥，权限 `0600`）。
2. 在 `~/.grok/config.toml` 写入/更新 `# >>> oh-my-cursor begin` 标记段（`oh-my-cursor-gateway`）。
3. 启动 `grok` 时注入 `OH_MY_CURSOR_PROVIDER_KEY`；模型名建议 `oh-my-cursor-gateway`（保存时自动补全）。

在设置里保存第三方地址/密钥时会 **自动同步** `config.toml` 标记段；设置里的「打开 grok 配置页」会在**新标签**打开 `/grok-config`，编辑完整文件。勾选「设为 grok 默认模型」会写入 `[models] default`。命令行请填 `grok`。

也可以放在启动环境里，不要写进仓库或命令参数：

```bash
export CURSOR_API_KEY=...
export CURSOR_API_KEYS='key-a,key-b'
```

一条密钥在还没有任何回复时因为鉴权或额度失败，会自动换下一条再跑同一句。聊天里看不到这次切换。

## 以前的对话

宽屏左侧常驻列表，`Ctrl/Cmd + B` 可折叠。侧栏顶部是「新对话」和筛选，底部是连接状态和「设置」。当前仓库目录名显示在软件名下面（只显示，不能在这里换路径）。`Ctrl/Cmd + K` 打开命令面板。顶栏左侧是当前会话标题，可点进去改名；侧栏里双击会话标题也可以改名。只有还是「未命名」时才会用首条消息自动命名。空闲会话悬停后可以删除，正在跑的那条删不掉。

顶栏右侧是 Diff、计划、终端、日志，都在当前窗口打开，顶栏有「对话」可以返回。同一个会话里还有任务时，再发一句会得到「这个会话已有任务在运行」。模型输入框（含设置里）会提示最近用过的 3 个模型名。一轮结束后，输入区会显示用量和窗口：`用量 输入 … · 输出 … · 窗口 已用 / 上限`（有缓存读写时会写上「缓存读」「缓存写」）。`grok` / `cursor-grok` 与 composer 一样按 20 万估算窗口；不足 1% 不会写成 0%。

## 外置页面

对话页只留当前这次对话：输入舱和侧栏里的会话。设置在 `/settings`。

记录、预览、管理，以及要整页编辑的配置，从顶栏进入，在当前窗口打开。顶栏有「对话」返回。页面自己用路由切换选中项。

和某次会话有关的列表写出**完整会话 id**。从对话顶栏打开时，地址带上当前会话 id；没有当前会话就打开不带 id 的列表。

| 页面 | 路径 | 做什么 |
|------|------|--------|
| 日志 | `/logs`、`/logs/:sessionId` | 运行记录。复制对话、导出 JSON |
| Diff | `/diff`、`/diff/:sessionId` | 分支 diff 与会话 diff，增删行用红绿字 |
| grok 配置 | `/grok-config` | 编辑 `~/.grok/config.toml` |
| 计划 | `/plans`、`/plans/:id` | 记录、预览、修改、作废、按此执行 |
| 终端 | `/terminal` | 在当前仓库里执行命令。点「新终端」可开多个，各自保留输出；一个在跑时另一个仍可输入 |
| 额度 | `/quotas` | 读 Jet Hub 的余额快照，领取调用本机插件。安装见 [额度与签到](./docs/quotas.md) |
| 设置 | `/settings` | 代理、命令、仓库路径、密钥和第三方推理 |

以后新增的记录或管理页按同一方式做：独立路由、从顶栏进入、列表带会话 id。不要在对话主区域用面板、抽屉或弹层来承载这些记录。

设置在 `/settings`，和上面这些页一样在当前窗口打开。侧栏底部和 `⌘K` 都能进去。grok 的完整 toml 仍在 `/grok-config`，从设置页进入。

## 同一个窗口

输入舱左下角是模式下拉，`Shift + Tab` 可以循环切换。右边是圆形发送按钮。

| 模式 | 做什么 |
|------|--------|
| 智能体 | 改代码 |
| 计划 | 先给步骤，不改文件。完成后到计划页打开、修改或执行 |
| 提问 | 只读，看代码 |
| 审查 | 只读。留空就是看当前仓库还没提交的改动 |
| 目标 | 写下要做到的结果。做到可以核对再停 |
| 调试 | 描述失败现象。先复现，再加最少的日志 |

空对话中间有四张起步卡片，点一下会切到对应模式并填入草稿。下一句还在这个会话里。`@` 可以插入仓库里的文件，会跳过 `node_modules`、`.git` 和 `dist`。发送：`Ctrl/Cmd + Enter`。

## 图片和文件

点「图片」或「文件」，也可以直接粘贴到输入框。截图没有文件名时，芯片显示「粘贴图片」。纯文字粘贴仍进输入框。单文件不超过 5MB，一条消息最多 8 个。png、jpeg、gif、webp 当作图片，其余当作文件。

## 改动对比

助手新建、修改或删除文件后，回复下面直接展开：

- 新建：绿字，前面是 `+`
- 删除：红字，前面是 `-`
- 修改：删掉的行是红的，加上的行是绿的，没变的行是灰的

## 本机数据

默认目录 `~/.oh-my-cursor`（可用环境变量 `OH_MY_CURSOR_HOME` 改）：

- `config.json`：仓库路径、命令行、模型
- `sessions/`：对话记录
- `logs/`：每次运行的原始流
- `plans/`：计划页里的计划，权限 `0600`
- `keys.json`：在设置里添加的本机密钥
- `provider.json`：第三方推理的地址和密钥，权限 `0600`
- `quotas.json`：插件确认领取之后记下的时间，以及永久积分锁定是否勾过。这不是各平台的余额，也不是令牌

## 额度从哪来

第三方积分不向 DSH 的编码对话要。DSH（`dsh --profile acp`）只跑对话。余额和真正的签到来自它的插件 **Jet Hub**（包名 `dsh-providers-hub`）。先在插件里登录，再由额度页调用本机 `127.0.0.1` 上的 `credits.claimAll`。安装、目录和失败时不会记成已领，见 [额度与签到](./docs/quotas.md)。

## 文档

- [0.1.0 探索与规划](./docs/0.1.0-planning.md)
- [0.2.0 规划](./docs/0.2.0-planning.md)
- [0.3.0 规划](./docs/0.3.0-planning.md)
- [0.4.0 规划](./docs/0.4.0-planning.md)
- [0.5.0 规划](./docs/0.5.0-planning.md)
- [0.5.1 规划](./docs/0.5.1-planning.md)
- [0.6.0 规划](./docs/0.6.0-planning.md)
- [0.7.0 规划](./docs/0.7.0-planning.md)
- [0.8.0 规划](./docs/0.8.0-planning.md)
- [0.9.0 规划](./docs/0.9.0-planning.md)
- [0.10.0 规划](./docs/0.10.0-planning.md)
- [0.11.0 规划](./docs/0.11.0-planning.md)
- [0.12.0 规划](./docs/0.12.0-planning.md)
- [1.0.0 规划](./docs/1.0.0-planning.md)
- [1.1.0 规划](./docs/1.1.0-planning.md)
- [2.0.0 规划](./docs/2.0.0-planning.md)
- [2.1.0 规划](./docs/2.1.0-planning.md)
- [1.2.0 规划](./docs/1.2.0-planning.md)
- [开发规范与产品边界](./docs/development-guidelines.md)
- [额度与签到](./docs/quotas.md)

## 本地对照仓库

规划时可以在旁边放着，不作为子模块：

- [oh-my-llm](https://github.com/yvbbrjdr/oh-my-llm)：流式增量怎么收成一条回复
- [omx-cursor](https://github.com/krisadas/omx-cursor)：命令行外面的编排，不是这一版的后端

## 许可

[MIT](./LICENSE)
