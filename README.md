# oh-my-cursor

本机自托管的中文对话壳。浏览器里是深色对话页，没有编辑器。左侧可以点开以前的对话。网关只听 `127.0.0.1`，在本机启动 Cursor 命令行。

![界面](./docs/color-refresh-desktop.gif)

[界面录像](./docs/color-refresh-desktop.webm)

**0.10.0 自测截图**（`pnpm dev` + fixture 命令行）：

| 侧栏与会话 | 双击重命名 | 用量与 Grok 窗口 |
|:---:|:---:|:---:|
| ![侧栏与对话](./docs/screenshot_0_10_chat_sidebar.png) | ![重命名](./docs/screenshot_0_10_rename_title.png) | ![用量行](./docs/screenshot_0_10_composer_usage.png) |

## 跑起来

需要 Node.js 20 或更高版本，以及 pnpm。命令行程序默认是 `agent`，可以用 `CURSOR_CLI_BIN` 换成别的路径。

```bash
pnpm install
pnpm dev
```

- 网页：<http://127.0.0.1:5173>
- 网关：<http://127.0.0.1:8787>

没有密钥时，顶栏是「未配置密钥」。配好之后是「已连接」。多个会话可以同时跑。悬停状态可以看到有几个会话正在运行。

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

在设置里保存第三方地址/密钥时会 **自动同步** `config.toml` 标记段；顶栏设置里可 **跳转到 grok 配置页**（`/grok-config`）编辑完整文件。勾选「设为 grok 默认模型」会写入 `[models] default`。命令行请填 `grok`。

也可以放在启动环境里，不要写进仓库或命令参数：

```bash
export CURSOR_API_KEY=...
export CURSOR_API_KEYS='key-a,key-b'
```

一条密钥在还没有任何回复时因为鉴权或额度失败，会自动换下一条再跑同一句。聊天里看不到这次切换。

## 以前的对话

宽屏左侧常驻列表，窄屏点顶栏「会话」打开抽屉。新的会话在上面，可搜标题，顶部是当前仓库的目录名（只显示，不能在这里换路径）。顶栏标题可点进去改名，侧栏里双击会话标题也可以改名；只有还是「未命名」时才会用首条消息自动命名。模型输入框（含设置里）会提示最近用过的 3 个模型名。

可以一边跑一边点开别的会话。同一个会话里还有任务时，再发一句会得到「这个会话已有任务在运行」。别的会话正在改同一个仓库时，输入区上方会写出来。空闲会话可以在行尾删除；正在跑的那条删不掉。新对话用顶栏「新对话」。顶栏「日志」会在**新标签页**打开当前会话的运行记录；左侧列表每条都写出完整会话 id，同一页里可复制对话文本或导出会话 JSON。顶栏「Diff」同样在新标签页打开 `/diff`：可切换 **分支 diff**（git 相对默认分支或未提交改动）与 **会话 diff**（本会话里工具改动的汇总），增删行用红/绿着色。一轮结束后，输入框内部最上面一行是用量和窗口：`用量 输入 … · 输出 … · 窗口 已用 / 上限`（有缓存读写时会写上「缓存读」「缓存写」）。`grok` / `cursor-grok` 与 composer 一样按 20 万估算窗口；不足 1% 不会写成 0%。侧栏搜索可以用 `Ctrl/Cmd + K` 聚焦。

## 同一个窗口

输入区从左到右：

| 按钮 | 做什么 |
|------|--------|
| 智能体 | 改代码。发送 |
| 计划 | 先给步骤，不改文件。完成后点「按此执行」 |
| 提问 | 只读，看代码 |
| 审查 | 只读。留空就是看当前仓库还没提交的改动 |
| 目标 | 写下要做到的结果，点「开始」。做到可以核对再停 |
| 调试 | 描述失败现象，点「开始调试」。先复现，再加最少的日志 |

下一句还在这个会话里。`@` 可以插入仓库里的文件，会跳过 `node_modules`、`.git` 和 `dist`。发送：`Ctrl/Cmd + Enter`。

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
- `keys.json`：在设置里添加的本机密钥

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

## 本地对照仓库

规划时可以在旁边放着，不作为子模块：

- [oh-my-llm](https://github.com/yvbbrjdr/oh-my-llm)：流式增量怎么收成一条回复
- [omx-cursor](https://github.com/krisadas/omx-cursor)：命令行外面的编排，不是这一版的后端

## 许可

[MIT](./LICENSE)
