import { aiCheckAvailable } from "../utils/aiRelevance";
import { Express } from "express";
import { CFG } from "../config";
import { getProxyPoolSize } from "../scraper/proxyPool";

export function registerHealthRoutes(app: Express): void {
  app.get("/api/health", (_, res) => {
    res.json({
      ok: true,
      proxyPoolSize: getProxyPoolSize(),
      scheduler: true,
      sqlite: true,
      maxCampaignSearches: CFG.MAX_CAMPAIGN_SEARCHES,
      aiCheck: aiCheckAvailable(),
    });
  });
}
