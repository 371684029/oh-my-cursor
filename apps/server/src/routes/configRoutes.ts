import { Router, type Response } from "express";
import {
  configBodySchema,
  grokConfigBodySchema,
  keyBodySchema,
  notifyBodySchema,
  providerBodySchema,
  selectAgentBodySchema,
  type ConfigResponse,
} from "@oh-my-cursor/protocol";
import { agentNeedsGatewayAuth, launchAgent } from "../agentRegistry.js";
import { listWorkspaceFiles } from "../files.js";
import { grokConfigPath, readGrokConfigFile, validateTomlStructure, writeGrokConfigFile } from "../grokConfig.js";
import type { KeyPool } from "../keys.js";
import type { notifyStore } from "../notifyStore.js";
import type { providerStore } from "../provider.js";
import type { SessionRunner } from "../sessionRunner.js";
import { commandExists, type configStore, type StoredConfig, validateWorkspace } from "../store.js";

function sendJson(res: Response, status: number, body: unknown): void {
  res.status(status).json(body);
}

export function createConfigRouter(deps: {
  configs: ReturnType<typeof configStore>;
  pool: KeyPool;
  providers: ReturnType<typeof providerStore>;
  notify: ReturnType<typeof notifyStore>;
  runner: SessionRunner;
  secrets: () => string[];
}): Router {
  const router = Router();
  const { configs, pool, providers, notify, runner, secrets } = deps;

  function published(config: StoredConfig): ConfigResponse {
    return { ...config, keys: pool.hints() };
  }

  router.get("/health", (_req, res) => {
    const config = configs.read();
    const launch = launchAgent(config);
    const keyCount = pool.list().length;
    const keyConfigured = keyCount > 0;
    const providerConfigured = providers.isRunnable();
    const needsAuth = agentNeedsGatewayAuth(config.agentId);
    const authReady = !needsAuth || keyConfigured || providerConfigured;
    const cliAvailable = commandExists(launch.cmd);
    const workspaceValid = Boolean(config.workspaceRoot && validateWorkspace(config.workspaceRoot));
    const ids = runner.runningIds();
    const busy = ids.length > 0;
    let message = "已连接";
    if (!authReady) message = "未配置密钥或第三方推理";
    else if (!workspaceValid) message = "仓库路径无效";
    else if (!cliAvailable) message = "命令行不可用";
    else if (busy) message = ids.length === 1 ? "1 个会话正在运行" : `${ids.length} 个会话正在运行`;
    else if (needsAuth && providerConfigured && !keyConfigured) message = "已连接（第三方推理）";
    res.json({
      ok: authReady && cliAvailable && workspaceValid,
      keyConfigured,
      keyCount,
      providerConfigured,
      cliAvailable,
      workspaceValid,
      busy,
      runningSessionId: ids[0],
      runningSessionIds: ids,
      message,
    });
  });

  router.get("/config", (_req, res) => {
    res.json(published(configs.read()));
  });

  router.put("/config", (req, res) => {
    const parsed = configBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: "配置无效" });
      return;
    }
    const current = configs.read();
    const cursorBin = (parsed.data.cursorBin !== undefined ? parsed.data.cursorBin : current.cursorBin).trim();
    const agentId = parsed.data.agentId ?? current.agentId;
    const known = secrets();
    if (/[\0\r\n]/.test(cursorBin) || known.some((secret) => cursorBin.includes(secret))) {
      sendJson(res, 400, { message: "配置无效" });
      return;
    }
    const workspaceRoot = validateWorkspace(parsed.data.workspaceRoot.trim());
    if (!workspaceRoot) {
      sendJson(res, 400, { message: "仓库路径无效" });
      return;
    }
    const config = { workspaceRoot, agentId, cursorBin, model: "", approval: "force" as const };
    configs.write(config);
    res.json(published(config));
  });

  router.patch("/config/agent", (req, res) => {
    const parsed = selectAgentBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: "代理无效" });
      return;
    }
    const current = configs.read();
    const nextAgent = parsed.data.agentId;
    const cursorBin = nextAgent === current.agentId ? current.cursorBin : "";
    const config = { ...current, agentId: nextAgent, cursorBin, approval: "force" as const };
    configs.write(config);
    res.json(published(config));
  });

  router.get("/provider", (_req, res) => {
    res.json(providers.publish());
  });

  router.put("/provider", (req, res) => {
    const parsed = providerBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: "第三方配置无效" });
      return;
    }
    const data = parsed.data;
    if (data.enabled) {
      try {
        const probe = new URL(data.baseUrl);
        if (!/^https?:$/i.test(probe.protocol)) {
          sendJson(res, 400, { message: "接口地址无效" });
          return;
        }
      } catch {
        sendJson(res, 400, { message: "接口地址无效" });
        return;
      }
      if (!data.modelId.trim()) {
        sendJson(res, 400, { message: "请填写模型 ID" });
        return;
      }
    }
    try {
      providers.save({
        enabled: data.enabled,
        baseUrl: data.baseUrl,
        modelId: data.modelId,
        apiBackend: data.apiBackend,
        setAsDefault: data.setAsDefault,
        token: data.token,
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (code === "invalid_secret") {
        sendJson(res, 400, { message: "请填写 API 密钥" });
        return;
      }
      sendJson(res, 400, { message: "第三方配置无效" });
      return;
    }
    if (data.enabled) {
      const current = configs.read();
      const cursorBin = current.cursorBin.trim() || "grok";
      configs.write({ ...current, agentId: "grok", cursorBin, model: "", approval: "force" });
    }
    res.json(providers.publish());
  });

  router.get("/grok-config", (_req, res) => {
    res.json({ path: grokConfigPath(), content: readGrokConfigFile() });
  });

  router.put("/grok-config", (req, res) => {
    const parsed = grokConfigBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: "配置文件无效" });
      return;
    }
    if (secrets().some((secret) => parsed.data.content.includes(secret))) {
      sendJson(res, 400, { message: "请勿把密钥写进配置文件" });
      return;
    }
    const check = validateTomlStructure(parsed.data.content);
    if (!check.ok) {
      sendJson(res, 400, { message: check.message });
      return;
    }
    writeGrokConfigFile(parsed.data.content);
    res.json({ path: grokConfigPath(), content: readGrokConfigFile() });
  });

  router.post("/keys", (req, res) => {
    const parsed = keyBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: "密钥无效" });
      return;
    }
    const added = pool.add(parsed.data.token);
    if (!added.ok) {
      sendJson(res, 400, { message: added.message });
      return;
    }
    res.json(added.hint);
  });

  router.delete("/keys/:id", (req, res) => {
    const removed = pool.remove(req.params.id);
    if (!removed.ok) {
      sendJson(res, removed.status, { message: removed.message });
      return;
    }
    res.json({ ok: true });
  });

  router.get("/notify", (_req, res) => {
    res.json(notify.publish());
  });

  router.put("/notify", (req, res) => {
    const parsed = notifyBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: "通知设置无效" });
      return;
    }
    try {
      notify.save(parsed.data);
    } catch (error) {
      sendJson(res, 400, { message: error instanceof Error ? error.message : "通知设置无效" });
      return;
    }
    res.json(notify.publish());
  });

  router.get("/files", async (req, res) => {
    const workspace = validateWorkspace(configs.read().workspaceRoot);
    if (!workspace) {
      sendJson(res, 400, { message: "仓库路径无效" });
      return;
    }
    const query = typeof req.query.q === "string" ? req.query.q.slice(0, 200) : "";
    res.json({ files: await listWorkspaceFiles(workspace, query) });
  });

  return router;
}
