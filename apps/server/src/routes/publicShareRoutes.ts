import { Router } from "express";
import type { PublicShareResponse } from "@oh-my-cursor/protocol";
import type { artifactStore } from "../artifactStore.js";
import { isAllowedHost } from "../security.js";
import { isShareToken, type shareStore } from "../shareStore.js";

export function createPublicShareRouter(deps: {
  shares: ReturnType<typeof shareStore>;
  artifacts: ReturnType<typeof artifactStore>;
}): Router {
  const router = Router();

  router.use((req, res, next) => {
    if (!isAllowedHost(req)) {
      res.status(403).json({ message: "不允许的访问主机" });
      return;
    }
    next();
  });

  router.get("/share/:token", (req, res) => {
    const token = req.params.token;
    if (!isShareToken(token)) {
      res.status(404).json({ message: "分享链接无效或已失效" });
      return;
    }
    const share = deps.shares.resolve(token);
    if (!share) {
      res.status(404).json({ message: "分享链接已过期或已撤销" });
      return;
    }
    const artifact = deps.artifacts.read(share.artifactId);
    if (!artifact) {
      res.status(404).json({ message: "分享内容已清理" });
      return;
    }
    const payload: PublicShareResponse = {
      kind: artifact.kind,
      title: artifact.title,
      createdAt: artifact.createdAt,
      truncated: artifact.truncated,
      expiresAt: share.expiresAt,
      payload: artifact.payload,
    };
    res.setHeader("Cache-Control", "no-store");
    res.json(payload);
  });

  return router;
}
