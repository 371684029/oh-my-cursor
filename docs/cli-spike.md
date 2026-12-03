# 命令行对照

0.1.0 的解析按规划文档 §4.2 实现，自测使用仿真命令行 `scripts/fixture-agent.mjs`，不代表本机已经跑过官方 `agent`。

在装有 Cursor 命令行、并且环境变量里有 `CURSOR_API_KEY` 的机器上，补记下面两项。对不上时只改 `packages/protocol/src/parseCli.ts`。

```bash
agent --version
agent -p --force --output-format stream-json --stream-partial-output "回复一个字：好"
```

当前解析认定：

- `system` 且 `subtype` 为 `init`：读取 `session_id`、`model`
- `assistant`：有 `timestamp_ms`、没有 `model_call_id` 的文本才追加。其余助手事件记为「重复内容已忽略」
- `tool_call`：`started` / `completed`。完成时如果参数里有 `path`，发出文件变更
- `result`：记日志。`subtype` 为 `error` 或 `failure` 时，整次运行记为失败。成功时可能有 `usage`（`inputTokens`、`outputTokens`、`cacheReadTokens`、`cacheWriteTokens`）和 `duration_ms`
- 非零退出码或标准错误：界面显示「启动失败」，原始内容只进日志

密钥不会写进 `~/.oh-my-cursor/logs/`。
