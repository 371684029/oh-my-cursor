import { randomBytes } from "node:crypto";

export interface JetHubCallResult {
  ok: boolean;
  status: number;
  error?: string;
  value?: unknown;
}

export interface JetHubClient {
  claim(provider: string): Promise<JetHubCallResult>;
  lock(provider: string, locked: boolean): Promise<JetHubCallResult>;
}

/** DSH Web UI port. The host stays on loopback so a quota action cannot be pointed at another machine. */
export function jetHubOrigin(): string {
  const raw = (process.env.DSH_PORT ?? "").trim();
  const parsed = raw ? Number(raw) : 8123;
  const port = Number.isInteger(parsed) && parsed > 0 && parsed < 65536 ? parsed : 8123;
  return `http://127.0.0.1:${port}`;
}

export async function callJetHub(
  method: string,
  payload: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<JetHubCallResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    const response = await fetchImpl(`${jetHubOrigin()}/api/jet-hub`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "client-request",
        rpcId: randomBytes(8).toString("hex"),
        method: "jet-hub",
        payload: { method, payload },
      }),
      redirect: "error",
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      const hint =
        response.status === 401
          ? "DSH 拒绝了这次调用。请先在本机打开 DSH，并在 Jet Hub 里登录过账号"
          : text.slice(0, 180) || `Jet Hub 返回 HTTP ${response.status}`;
      return { ok: false, status: response.status, error: hint };
    }
    let parsed: { result?: { ok?: boolean; error?: { message?: string }; value?: unknown } };
    try {
      parsed = JSON.parse(text) as typeof parsed;
    } catch {
      return { ok: false, status: response.status, error: "Jet Hub 返回的不是 JSON" };
    }
    const result = parsed.result;
    if (!result || result.ok === false) {
      return { ok: false, status: response.status, error: result?.error?.message || "Jet Hub 拒绝了这次调用" };
    }
    return { ok: true, status: response.status, value: result.value };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    const redirected = error instanceof Error && /redirect/i.test(error.message);
    return {
      ok: false,
      status: 0,
      error: aborted
        ? "连接 Jet Hub 超时"
        : redirected
          ? "Jet Hub 试图把请求转到别的地址，已拒绝"
          : "连不上本机 DSH。请先启动 DSH（默认 127.0.0.1:8123），并安装插件 dsh-providers-hub",
    };
  } finally {
    clearTimeout(timer);
  }
}

export function liveJetHubClient(fetchImpl?: typeof fetch): JetHubClient {
  const fetchFn = fetchImpl ?? fetch;
  return {
    claim: (provider) => callJetHub("credits.claimAll", { provider }, fetchFn),
    lock: (provider, locked) => callJetHub("credits.permanentLock", { provider, locked }, fetchFn),
  };
}
