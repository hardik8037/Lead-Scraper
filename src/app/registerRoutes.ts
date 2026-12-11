import { Express } from "express";
import { registerPlatformRoutes } from "../routes/platform.routes";
import { registerHealthRoutes } from "../routes/health.routes";
import { registerJobRoutes } from "../routes/jobs.routes";
import { registerScheduleRoutes } from "../routes/schedules.routes";
import { registerWebhookRoutes } from "../routes/webhooks.routes";
import { registerDedupRoutes } from "../routes/dedup.routes";
import { registerExportRoutes } from "../routes/exports.routes";
import { registerAuthRoutes } from "../modules/auth/auth.routes";
import { locationRoutes } from "../routes/locations.routes";
import { registerAiRoutes } from "../routes/ai.routes";

export function registerRoutes(app: Express): void {
  registerHealthRoutes(app);
  registerAiRoutes(app);
  registerAuthRoutes(app);
  registerExportRoutes(app);
  registerJobRoutes(app);
  registerScheduleRoutes(app);
  registerWebhookRoutes(app);
  registerDedupRoutes(app);
  registerPlatformRoutes(app);
  app.use("/api/locations", locationRoutes);
}
