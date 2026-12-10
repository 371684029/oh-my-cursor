import { Router, type Response } from "express";
import { quotaClaimBodySchema, quotaPrefsBodySchema, quotaSettingsBodySchema } from "@oh-my-cursor/protocol";
import type { QuotaService } from "../quotas.js";

function sendJson(res: Response, status: number, body: unknown): void {
  res.status(status).json(body);
}

export function createQuotaRouter(deps: { quotas: QuotaService }): Router {
  const router = Router();
  const { quotas } = deps;

  router.get("/quotas", (_req, res) => {
    res.json(quotas.overview());
  });

  router.post("/quotas/refresh", (_req, res) => {
    res.json(quotas.refresh());
  });

  router.post("/quotas/claim", async (req, res) => {
    const parsed = quotaClaimBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "领取参数无效" });
      return;
    }
    const result = await quotas.claim(parsed.data);
    res.json(result);
  });

  router.patch("/quotas/:id/prefs", async (req, res) => {
    const parsed = quotaPrefsBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: parsed.error.issues[0]?.message ?? "偏好参数无效" });
      return;
    }
    const updated = await quotas.updatePrefs(req.params.id, parsed.data);
    if (!updated.ok) {
      sendJson(res, updated.status, { message: updated.message });
      return;
    }
    res.json(updated.overview);
  });

  router.put("/quotas/settings", (req, res) => {
    const parsed = quotaSettingsBodySchema.safeParse(req.body);
    if (!parsed.success) {
      sendJson(res, 400, { message: "设置参数无效" });
      return;
    }
    const updated = quotas.updateSettings(parsed.data.dshHome);
    if (!updated.ok) {
      sendJson(res, updated.status, { message: updated.message });
      return;
    }
    res.json(updated.overview);
  });

  return router;
}
