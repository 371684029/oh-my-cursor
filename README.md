# oh-my-cursor

本机自托管的中文对话壳，没有内置编辑器。浏览器里是深色对话页，底层在本机运行 Cursor 命令行智能体。

## 技术栈

- 前端：Vue 3、Vite、TypeScript
- 后端：Express、套接字，只听本机

## 状态

0.4.0 可以在本机跑起来：同一个窗口里连续对话，设置里可以配置多条 `CURSOR_API_KEY`。输入区可以切到计划、提问、审查、目标和调试。图片和文件可以上传，也可以直接粘贴。文件的新建、修改和删除会用绿字和红字展开。没有密钥时，健康检查会返回「未配置密钥」。下一条密钥会在失败前自动换上，页面上看不到这个过程。

## 本地开发

需要 Node.js 20 或更高版本，以及 pnpm。

```bash
pnpm install
pnpm dev
```

- 网页：<http://127.0.0.1:5173>
- 网关：<http://127.0.0.1:8787>

密钥不要写进仓库或命令参数。在设置里配置 `CURSOR_API_KEY`，可以一次粘贴多条，用逗号或换行分开。页面只显示末四位。也可以放在环境变量里：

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
- [0.3.0 规划](./docs/0.3.0-planning.md)
- [0.4.0 规划](./docs/0.4.0-planning.md)

## 本地对照仓库

规划时可以在旁边放着，不作为子模块：

- [oh-my-llm](https://github.com/yvbbrjdr/oh-my-llm)：流式增量怎么收成一条回复
- [omx-cursor](https://github.com/krisadas/omx-cursor)：命令行外面的编排，不是这一版的后端

## 许可

未定
