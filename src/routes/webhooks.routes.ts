import { Express } from "express";
import { requireAuthOrApiKey } from "../middleware/requireAuthOrApiKey";
import { sanitize } from "../core/runtime";
import { testWebhook } from "../services/webhook";

export function registerWebhookRoutes(app: Express): void {
  app.post("/api/webhook/test", requireAuthOrApiKey, async (req, res) => {
    const url = sanitize((req.body as Record<string, unknown>).url, 500);
    if (!url) {
      res.status(400).json({ error: "Webhook URL required." });
      return;
    }

    try {
      await testWebhook(url);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Webhook test failed." });
    }
  });
}
