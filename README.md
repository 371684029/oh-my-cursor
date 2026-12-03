# oh-my-cursor

本机自托管的中文对话壳，没有内置编辑器。浏览器里是深色对话页，底层在本机运行 Cursor 命令行智能体。

## 技术栈

- 前端：Vue 3、Vite、TypeScript
- 后端：Express、套接字，只听 `127.0.0.1:8787`
- 协议：`packages/protocol`

## 启动

```bash
pnpm install
export CURSOR_API_KEY=你的密钥
pnpm dev
```

打开 [http://127.0.0.1:5173](http://127.0.0.1:5173)。在设置里填写本机仓库的绝对路径，然后发送一条提示。

密钥只放在环境变量里，不进设置、不进命令参数、不进日志。这一版每次对话只发一条，下一句要点「新对话」。命令行不在本机时，可以把 `CURSOR_CLI_BIN` 指到可执行文件。

## 自测

```bash
pnpm test
pnpm typecheck
pnpm build
```

接口测试使用 `apps/server/fixtures/fake-agent.mjs`，不调用真实的 Cursor 接口。真实输出还要对一次本机命令行，见 [docs/cli-spike.md](./docs/cli-spike.md)。

## 文档

- [0.1.0 探索与规划](./docs/0.1.0-planning.md)

## 本地对照仓库

规划时可以在旁边放着，不作为子模块：

- [oh-my-llm](https://github.com/yvbbrjdr/oh-my-llm)：流式增量怎么收成一条回复
- [omx-cursor](https://github.com/krisadas/omx-cursor)：命令行外面的编排，不是这一版的后端

## 许可

未定
