import type { HealthResponse } from "@oh-my-cursor/protocol";

export interface ConnectionDisplay {
  label: string;
  live: boolean;
  title: string;
}

export function deriveConnectionState(health: HealthResponse | null): ConnectionDisplay {
  if (!health) {
    return { label: "未连接", live: false, title: "无法连接到本机网关" };
  }
  if (health.ok) {
    const label = health.busy ? health.message : "已连接";
    const details: string[] = [];
    if (health.keyCount > 1) details.push(`已配置 ${health.keyCount} 个密钥`);
    if (health.providerConfigured && !health.keyConfigured) details.push("第三方推理");
    const title = details.length > 0 ? `${health.message}（${details.join("，")}）` : health.message;
    return { label, live: true, title };
  }
  return {
    label: health.message || "未就绪",
    live: false,
    title: health.message || "未就绪",
  };
}
