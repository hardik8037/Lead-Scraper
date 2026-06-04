import { Express } from "express";
import { requireAuthOrApiKey } from "../middleware/requireAuthOrApiKey";
import { clearSeen, getSeenCount } from "../storage/dedupStore";

export function registerDedupRoutes(app: Express): void {
  app.get("/api/dedup/stats", requireAuthOrApiKey, async (_, res) => {
    try {
      res.json({ seenUrlCount: await getSeenCount() });
    } catch {
      res.status(500).json({ error: "Failed." });
    }
  });

  app.delete("/api/dedup", requireAuthOrApiKey, async (_, res) => {
    try {
      await clearSeen();
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: "Failed." });
    }
  });
}
