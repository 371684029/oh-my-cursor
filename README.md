# oh-my-cursor

本机自托管的中文对话壳，没有内置编辑器。浏览器里是深色对话页，底层在本机运行 Cursor 命令行智能体。

## 技术栈

- 前端：Vue 3、Vite、TypeScript
- 后端：Express、套接字，只听本机

## 状态

0.2.0 可以在本机跑起来：中文对话页、日志页，以及只听 `127.0.0.1` 的网关。同一会话可以接着说。没有密钥时，健康检查会返回「未配置密钥」。下一条密钥会在失败前自动换上，页面上看不到这个过程。

## 本地开发

需要 Node.js 20 或更高版本，以及 pnpm。

```bash
pnpm install
pnpm dev
```

- 网页：<http://127.0.0.1:5173>
- 网关：<http://127.0.0.1:8787>

密钥不要写进仓库、命令参数或页面。可以放一条，也可以放多条；设置里添加的密钥只留在本机目录，接口只返回末四位。

```bash
export CURSOR_API_KEY=...
export CURSOR_API_KEYS='key-a,key-b'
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
- [0.2.0 规划](./docs/0.2.0-planning.md)

## 本地对照仓库

规划时可以在旁边放着，不作为子模块：

- [oh-my-llm](https://github.com/yvbbrjdr/oh-my-llm)：流式增量怎么收成一条回复
- [omx-cursor](https://github.com/krisadas/omx-cursor)：命令行外面的编排，不是这一版的后端

## 许可

未定
