# oh-my-cursor

本机自托管的中文对话壳，没有内置编辑器。浏览器里是深色对话页，底层在本机运行 Cursor 命令行智能体。

## 技术栈

- 前端：Vue 3、Vite、TypeScript
- 后端：Express、套接字，只听本机

## 状态

0.1.0 可以在本机跑起来：中文对话页、日志页，以及只听 `127.0.0.1` 的网关。没有 `CURSOR_API_KEY` 时，健康检查会返回「未配置密钥」。

## 本地开发

需要 Node.js 20 或更高版本，以及 pnpm。

```bash
pnpm install
pnpm dev
```

- 网页：<http://127.0.0.1:5173>
- 网关：<http://127.0.0.1:8787>

密钥只放在环境变量里，不要写进仓库、配置或命令参数：

```bash
export CURSOR_API_KEY=...
pnpm dev
```

可选：`CURSOR_CLI_BIN` 指向命令行程序，默认是 `agent`。

```bash
pnpm test
pnpm typecheck
pnpm build
```

## 文档

- [0.1.0 探索与规划](./docs/0.1.0-planning.md)

## 本地对照仓库

规划时可以在旁边放着，不作为子模块：

- [oh-my-llm](https://github.com/yvbbrjdr/oh-my-llm)：流式增量怎么收成一条回复
- [omx-cursor](https://github.com/krisadas/omx-cursor)：命令行外面的编排，不是这一版的后端

## 许可

未定
