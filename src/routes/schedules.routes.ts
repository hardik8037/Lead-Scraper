import { Express } from "express";
import cron from "node-cron";
import { CFG } from "../config";
import { requireAuthOrApiKey } from "../middleware/requireAuthOrApiKey";
import { strictLimiter } from "../middleware/rateLimit";
import { parseScheduleBody, requestSearchCount } from "../modules/campaigns/campaignInputs";
import { createSchedule, deleteSchedule, listSchedules } from "../storage/scheduleStore";
import { reloadScheduler } from "../scheduler";

function isValidTimezone(value: string): boolean {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function registerScheduleRoutes(app: Express): void {
  app.get("/api/schedules", requireAuthOrApiKey, (req, res) => {
    res.json({ schedules: listSchedules(req.auth?.userId) });
  });

  app.post("/api/schedules", requireAuthOrApiKey, strictLimiter, (req, res) => {
    const input = parseScheduleBody(req.body as Record<string, unknown>);
    if (!input) {
      res.status(400).json({ error: "name, cron, timezone, category, and city are required." });
      return;
    }

    if (!cron.validate(input.cron)) {
      res.status(400).json({ error: "Invalid cron expression." });
      return;
    }

    if (!isValidTimezone(input.timezone)) {
      res.status(400).json({ error: "Invalid timezone." });
      return;
    }

    if (requestSearchCount(input.request) > CFG.MAX_CAMPAIGN_SEARCHES) {
      res.status(400).json({ error: `Schedule too large. Maximum allowed searches: ${CFG.MAX_CAMPAIGN_SEARCHES}.` });
      return;
    }

    const schedule = createSchedule(input, req.auth?.userId ?? null);
    reloadScheduler();
    res.status(201).json(schedule);
  });

  app.delete("/api/schedules/:id", requireAuthOrApiKey, (req, res) => {
    const ok = deleteSchedule(req.params.id, req.auth?.userId);
    if (!ok) {
      res.status(404).json({ error: "Not found." });
      return;
    }

    reloadScheduler();
    res.json({ ok: true });
  });
}
