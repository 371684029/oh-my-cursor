# 额度与签到

打开应用后点顶栏「额度」。同一套 5 步写在页面上，按「做完的标志」逐项做即可。下面是同一份步骤，方便不打开页面时查阅。

`/quotas` 上的第三方积分不向 DSH 的编码对话进程查询，也不自己登录 CodeArts、CodeBuddy、TRAE 等平台。

| | 是什么 | 和额度页的关系 |
|---|---|---|
| **DSH** | 本机编码代理 DeepSeek Harness。对话时网关执行 `dsh --profile acp` | 只负责编码对话。额度页不向这个进程要余额 |
| **Jet Hub** | DSH 的插件，包名 `dsh-providers-hub` | 登录各平台、真正向上游领取。oh-my-cursor 只调用本机插件已经提供的接口，并读它落下的余额文件 |

oh-my-cursor 不保存各平台的令牌或 Cookie。登录只在 Jet Hub 的设置页完成。

## 页面上的 5 步

1. **安装并打开 DSH。** 做完的标志：浏览器能打开 `http://127.0.0.1:8123`。换端口时设置 `DSH_PORT`，主机保持 `127.0.0.1`。8326 不是签到端口。
2. **安装插件 Jet Hub。** 包名 `dsh-providers-hub`。桌面版执行 `dsh plugin add dsh-providers-hub`。已经开着 DSH 网页时执行 `dsh plugin --profile web add dsh-providers-hub`。做完的标志：在 DSH 里能打开「Jet Hub」（或「设置 → 插件 → Jet Hub」）。插件没有斜杠命令。仓库在 <https://gitee.com/iJetLi/deepseek-harness-codearts>，GitHub 镜像是 `iJetLi/dsh-providers-hub`。
3. **在 Jet Hub 里登录平台。** 账号密码只填在插件里。做完的标志：回到额度页点「刷新同步」，右上角变成「已读到余额」。没有账号的平台显示「未接入」，不算「今日可领」。
4. **对一下数据目录。** 点「快照目录」。留空使用 `$DSH_HOME`，没设置时是 `~/.dsh`。余额文件是其中的 `jet-hub/cache/balance-readings.json`。做完的标志：刷新后不再显示「目录里没有快照」。
5. **回到本页再领取。** 先「刷新同步」，再点某一行的「领取」或右上角「一键领取全部」。做完的标志：插件确认后那一行变成「今日已领」。ZCode 要验证码，一键领取会跳过；点「交给插件」时插件可能打开浏览器。

## 领取时实际发生什么

oh-my-cursor 只向 `http://127.0.0.1:<DSH_PORT 或 8123>/api/jet-hub` 发 JSON。一键领取按平台顺序调用，一次一个，方法是 `credits.claimAll`，载荷是 `{ "provider": "buddy" }` 这种平台 id。

成功时插件返回每个账号的 `outcome.kind`：`claimed`、`already-claimed`、`failed`，或活动未开启时的 `inactive`。只有插件确认领到或本周期已经领过，oh-my-cursor 才在 `~/.oh-my-cursor/quotas.json` 记下时间。

下面几种情况页面显示失败，并且**不会**写成已领：

- 本机没有 DSH，连接被拒绝或超时
- DSH 返回 401（先在本机打开 DSH，并在 Jet Hub 里登录过）
- 插件返回 `ok: false`，或某个账号领取失败

锁定永久积分走同一条地址，方法是 `credits.permanentLock`，载荷是 `{ "provider", "locked" }`。插件把它写进 `jet-hub/permanent-locks.json`。平台没有永久积分池时，页面直接拒绝，不会发请求。

ZCode 需要浏览器验证码。一键领取全部会跳过它。单独点「交给插件」会把这一次交给插件，插件可能打开本机浏览器。

## 余额从哪个文件来

优先读插件写下的实时余额：

`~/.dsh/jet-hub/cache/balance-readings.json`

文件版本是 `1`。`readings` 的键是 `平台:账号`，值里的 `reading` 带剩余额度和到期时间。读到某个平台的账号后，这一行才可能是「今日可领」。

下面四个旧文件名如果还在 `jet-hub/` 里，也会读，用来兼容已经导出的快照：

- `credits-cache.json`
- `state.json`
- `checkin-state.json`
- `accounts.json`

同一平台若同时出现在实时余额里，以 `balance-readings.json` 的账号和余额为准。令牌、Cookie、密钥即使出现在这些文件里也会丢掉，不会进页面、接口或日志。

账号池在 `jet-hub/state.json` 的 `accounts` 数组里。额度页只读每条账号的 `provider`、`enabled`、`expiresAt`、`refreshable`，用来显示登录是否还有效。`credentialRef`、令牌、Cookie 不读取、不返回。用量流水在 `jet-hub/token-ledger.json`，额度页不展示。

没有这些文件时，页面仍列出内置平台目录，状态是「目录里没有快照」。没有账号的每日签到平台显示「未接入」。

Cursor、grok build、OpenCode、Claude、Codex 这几行是本应用自己的 ACP 代理。「已安装」只表示本机能找到对应命令，不表示读过它们的账单。

名为 DSH 的那一行如果出现积分，是把快照里各平台积分加在一起，不是 DSH 产品自己的账单。

## 登录还有效吗

登录在 Jet Hub 里做一次。领取时不再要密码。到期时间用插件写在账号上的 `expiresAt`，这是平台自己的时间，不是本应用写死的天数。

- `refreshable` 为 true：这一行写「有效至某日 · 自动续期」。WorkBuddy、CodeBuddy 属于这一类。
- 平台是 ZCode，或 `refreshable` 为 false：写「不能自动续期」。
- `expiresAt` 早于现在：写「登录已于某日过期」。
- 有账号但没有 `expiresAt`：写「已登录」，不编一个有效天数。

## 本页不会做的事

- 不自己实现各平台的登录和签到协议。
- 不读取插件里的令牌或 Cookie。
- 不把额度请求发到 `127.0.0.1` 以外的地址，也不跟随跳转到别的主机。
