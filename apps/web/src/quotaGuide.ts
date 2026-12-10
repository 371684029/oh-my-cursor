export interface QuotaGuideCommand {
  label: string;
  text: string;
}

export interface QuotaGuideStep {
  title: string;
  done: string;
  body: string[];
  commands?: QuotaGuideCommand[];
}

export interface QuotaGuideTerm {
  word: string;
  meaning: string;
}

/** Shown on /quotas. Keep the commands identical to docs/quotas.md. */
export const QUOTA_GUIDE_STEPS: QuotaGuideStep[] = [
  {
    title: "安装并打开 DSH",
    done: "浏览器能打开 http://127.0.0.1:8123",
    body: [
      "DSH 是装在这台电脑上的程序，全名 DeepSeek Harness。先安装它，再打开它自带的网页。",
      "网页默认端口是 8123。如果你改过端口，启动本应用之前先设置环境变量 DSH_PORT，填同一个数字。地址保持 127.0.0.1，不要写成别的电脑。",
      "8326 是另一个接口，打开它不算这一步完成。",
    ],
  },
  {
    title: "安装插件 Jet Hub",
    done: "在 DSH 里能打开「Jet Hub」",
    body: [
      "签到靠插件，不靠 DSH 的编码对话。插件包名是 dsh-providers-hub。下面两条命令二选一。",
      "装好后，在 DSH 里直接打开 Jet Hub，或走「设置 → 插件 → Jet Hub」。这个插件没有斜杠命令。",
    ],
    commands: [
      { label: "桌面版 DSH", text: "dsh plugin add dsh-providers-hub" },
      { label: "已经开着 DSH 网页", text: "dsh plugin --profile web add dsh-providers-hub" },
    ],
  },
  {
    title: "在 Jet Hub 里登录平台",
    done: "回到本页点「刷新同步」后，右上角变成「已读到余额」",
    body: [
      "在 Jet Hub 里至少登录一个要领积分的平台，例如 CodeBuddy。账号密码只填在插件那一页。登录一次即可，不用每次领取都再登。",
      "本页不向你要密码，也不保存令牌。还没登录的平台会显示「未接入」，不算进「今日可领」。",
      "每一行会写出插件记下的到期时间：还有效、已过期，或这个平台不能自动续期。插件没记下时间时，不会编一个天数。",
    ],
  },
  {
    title: "对一下数据目录",
    done: "点「刷新同步」后不再显示「目录里没有快照」",
    body: [
      "点本页右上角「快照目录」。留空表示用环境变量 DSH_HOME，没设过就是你家目录下的 .dsh。",
      "余额文件在这个目录里的 jet-hub/cache/balance-readings.json。目录填错时，会一直显示「目录里没有快照」。",
    ],
  },
  {
    title: "回到本页再领取",
    done: "插件确认领到后，那一行变成「今日已领」",
    body: [
      "先点「刷新同步」。某一行变成「今日可领」后，点该行的「领取」，或点右上角「一键领取全部」。一键领取是一家接一家问插件。",
      "ZCode 要过验证码，一键领取会跳过它。要领 ZCode，点那一行的「交给插件」，插件可能会打开浏览器。",
      "只有插件说领到了，才会记成已领。DSH 没开、端口不对或插件拒绝时，回执是失败，不会变成「今日已领」。",
    ],
  },
];

export const QUOTA_GUIDE_TERMS: QuotaGuideTerm[] = [
  { word: "目录里没有快照", meaning: "还没读到余额文件。先做完前 3 步，再点「刷新同步」。" },
  { word: "未接入", meaning: "Jet Hub 里还没有这个平台的账号。它不会出现在「今日可领」里。" },
  { word: "今日可领", meaning: "已经读到账号，可以点这一行的「领取」。" },
  { word: "连不上本机 DSH", meaning: "DSH 网页没开，或端口不是 8123（也不是你设的 DSH_PORT）。这一次没有记成已领。" },
  { word: "交给插件", meaning: "只出现在需要验证码的 ZCode。点它会把这一次交给插件，插件可能打开浏览器。" },
  { word: "自动续期", meaning: "到期时间来自 Jet Hub 的 state.json，只读 expiresAt。写着自动续期的，不用每次领取都再登录。" },
  { word: "不能自动续期", meaning: "到期后要回 Jet Hub 重新登录。ZCode 属于这一类。" },
  { word: "登录已过期", meaning: "这一行写「登录已于某日过期」时，到 Jet Hub 重新登录。" },
];
