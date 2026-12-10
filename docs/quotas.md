# 额度从哪来

`/quotas` 上的第三方积分**不向 DSH 对话进程查询**，也**不调用** CodeArts、CodeBuddy、TRAE 等平台的接口。

两件名字相近的事要分开：

| | 是什么 | 和额度页的关系 |
|---|---|---|
| **DSH** | 本机编码代理 DeepSeek Harness。对话时网关执行 `dsh --profile acp` | 只负责编码对话。额度页不向这个进程要余额，也不靠它去签到 |
| **Jet Hub** | DSH 的插件，包名 `dsh-providers-hub` | 在插件自己的设置页登录各平台、签到、领取积分，并把结果写进本机目录。额度页只读这些文件 |

插件的登录、续期、一键领取、永久积分锁定都在 Jet Hub 设置页完成（DSH 里打开「Jet Hub」，或「设置 → 插件 → Jet Hub」）。oh-my-cursor 不加载这个插件，也不替它发请求。

## 本页实际读什么

默认目录是 `$DSH_HOME`，没设置时是 `~/.dsh`。额度页只看其中的 `jet-hub/`，并且只认这四个文件：

- `credits-cache.json`
- `state.json`
- `checkin-state.json`
- `accounts.json`

读到的是余额、资源包到期时间、账号数量和签到时间。令牌、Cookie、密钥即使出现在文件里也会丢掉，不会进页面、接口或日志。

四个文件都不存在时，页面仍列出内置的平台目录：谁支持每日签到、几点刷新、官网地址。这时没有余额。状态显示为「目录里没有快照」。

Cursor、grok build、OpenCode、Claude、Codex 这几行是本应用自己的 ACP 代理。「已安装」只表示本机能找到对应命令，**不表示**读过它们的账单。

名为 DSH 的那一行如果出现积分，是把快照里各平台积分加在一起，不是 DSH 产品自己的账单。

## 本页不会做的事

- 不启动 `dsh` 来查额度。
- 不调用 Jet Hub，也不调用各平台。
- 页面上的「领取」和「锁定永久积分」只写进 `~/.oh-my-cursor/quotas.json`，用来记住你在这里标过。插件不会因此去领，永久积分也不会因此被锁住。真正的领取和锁定在 Jet Hub 设置页。

## 和插件真实文件的差别

Jet Hub 当前把账号池写在 `jet-hub/state.json`，把实时余额写在 `jet-hub/cache/balance-readings.json`，把历史用量写在 `jet-hub/token-ledger.json`。

本页会读 `state.json`，**还不读** `cache/balance-readings.json` 和 `token-ledger.json`。只安装插件、目录里没有上面列出的四个文件名时，额度页的余额仍然是空的。
