import { Express } from "express";
import { CFG } from "../config";
import { buildBaseUrl } from "../core/runtime";
import { requireAuthOrApiKey } from "../middleware/requireAuthOrApiKey";
import { strictLimiter } from "../middleware/rateLimit";
import { getJob, getResumeState, listJobs, setPauseRequested, setSkipRequested, updateJob, setCancelRequested, saveResumeState, clearAllJobs, clearAllErrorLogs, skipEmailEnrichment, renameJob } from "../storage/jobStore";
import { clearSeen } from "../storage/dedupStore";
import { clearAllJobStates } from "../storage/jobPersist";
import { toCampaignRequest, requestSearchCount } from "../modules/campaigns/campaignInputs";
import { createJob, runJob } from "../modules/jobs/job.service";
import { toListItem } from "../modules/jobs/job.presenter";
import { clearJobDedup, getReEnrichStatus, startReEnrich, getLinkedInTargets, saveLinkedInPhone, deleteJobs, startAiCheck, getAiCheckStatus } from "../modules/jobs/jobTools";
import { extractPhoneFromText } from "../scraper/linkedinScraper";

export function registerJobRoutes(app: Express): void {
  app.get("/api/jobs", requireAuthOrApiKey, (req, res) => {
    res.json({ jobs: listJobs(req.auth?.userId).map(toListItem) });
  });

  app.post("/api/jobs/clear", requireAuthOrApiKey, async (req, res) => {
    const { type } = req.body || {};
    
    if (type === "errors") {
      clearAllErrorLogs(req.auth?.userId);
    } else if (type === "jobs") {
      clearAllJobs(req.auth?.userId);
    } else {
      // type === "all" or not specified
      clearAllJobs(req.auth?.userId);
      await clearSeen();
      await clearAllJobStates();
    }
    res.json({ ok: true });
  });

  // Delete selected jobs (and their export files). Body: { ids: string[], clearDedup?: boolean }
  app.post("/api/jobs/delete", requireAuthOrApiKey, async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((x: unknown) => typeof x === "string").slice(0, 500) : [];
    if (!ids.length) { res.status(400).json({ error: "ids required." }); return; }
    res.json(await deleteJobs(ids, req.auth?.userId, req.body?.clearDedup === true));
  });

  app.delete("/api/jobs/clear", requireAuthOrApiKey, async (req, res) => {
    const { type } = req.body || {};
    
    if (type === "errors") {
      clearAllErrorLogs(req.auth?.userId);
    } else if (type === "jobs") {
      clearAllJobs(req.auth?.userId);
    } else {
      clearAllJobs(req.auth?.userId);
      await clearSeen();
      await clearAllJobStates();
    }
    res.json({ ok: true });
  });

  app.get("/api/jobs/:id", requireAuthOrApiKey, (req, res) => {
    const job = getJob(req.params.id, req.auth?.userId);
    if (!job) {
      res.status(404).json({ error: "Not found." });
      return;
    }
    res.json(job);
  });

  app.get("/api/jobs/:id/errors", requireAuthOrApiKey, (req, res) => {
    const job = getJob(req.params.id, req.auth?.userId);
    if (!job) {
      res.status(404).json({ error: "Not found." });
      return;
    }
    res.json({ errorLog: job.errorLog });
  });

  app.post("/api/jobs/:id/rename", requireAuthOrApiKey, (req, res) => {
    const job = getJob(req.params.id, req.auth?.userId);
    if (!job) {
      res.status(404).json({ error: "Not found." });
      return;
    }
    const { name } = req.body || {};
    if (!name || typeof name !== "string" || !name.trim()) {
      res.status(400).json({ error: "Name is required." });
      return;
    }
    renameJob(job.id, name.trim());
    res.json({ ok: true });
  });

  app.post("/api/jobs/maps", requireAuthOrApiKey, strictLimiter, (req, res) => {
    const request = toCampaignRequest(req.body as Record<string, unknown>);
    if (!request) {
      res.status(400).json({ error: "At least one category and city required." });
      return;
    }

    if (requestSearchCount(request) > CFG.MAX_CAMPAIGN_SEARCHES) {
      res.status(400).json({ error: `Campaign too large. Maximum allowed searches: ${CFG.MAX_CAMPAIGN_SEARCHES}.` });
      return;
    }

    const job = createJob(request, req.auth?.userId ?? null);
    const baseUrl = buildBaseUrl(req.protocol, req.get("host"));
    void runJob(job.id, baseUrl);
    res.status(202).json(job);
  });

  app.post("/api/jobs/:id/pause", requireAuthOrApiKey, (req, res) => {
    const job = getJob(req.params.id, req.auth?.userId);
    if (!job) {
      res.status(404).json({ error: "Not found." });
      return;
    }
    if (job.status !== "running") {
      res.status(400).json({ error: "Not running." });
      return;
    }

    setPauseRequested(job.id, true);
    updateJob(job.id, { progress: { ...job.progress, message: "Pause requested - finishing current search..." } });
    res.json({ ok: true });
  });

  app.post("/api/jobs/:id/skip", requireAuthOrApiKey, (req, res) => {
    const job = getJob(req.params.id, req.auth?.userId);
    if (!job) {
      res.status(404).json({ error: "Not found." });
      return;
    }
    if (job.status !== "running") {
      res.status(400).json({ error: "Not running." });
      return;
    }

    setSkipRequested(job.id, true);
    updateJob(job.id, { progress: { ...job.progress, message: "Skip requested - finishing current search/city..." } });
    res.json({ ok: true });
  });

  app.post("/api/jobs/:id/cancel", requireAuthOrApiKey, (req, res) => {
    const job = getJob(req.params.id, req.auth?.userId);
    if (!job) {
      res.status(404).json({ error: "Not found." });
      return;
    }

    if (job.status === "completed" || job.status === "failed") {
      res.status(400).json({ error: "Job already finished." });
      return;
    }

    if (job.status === "running") {
      setCancelRequested(job.id, true);
      updateJob(job.id, { progress: { ...job.progress, message: "Cancel requested - stopping browser..." } });
      res.json({ ok: true });
    } else {
      saveResumeState(job.id, null);
      setPauseRequested(job.id, false);
      setCancelRequested(job.id, false);
      updateJob(job.id, {
        status: "failed",
        progress: { stage: "failed", message: "Cancelled by user.", totalPlaces: 0, processedPlaces: 0, rowsCollected: 0 },
        error: "Cancelled by user.",
      });
      res.json({ ok: true });
    }
  });

  app.post("/api/jobs/:id/resume", requireAuthOrApiKey, (req, res) => {
    const job = getJob(req.params.id, req.auth?.userId);
    if (!job) {
      res.status(404).json({ error: "Not found." });
      return;
    }
    if (job.status !== "paused") {
      res.status(400).json({ error: "Not paused." });
      return;
    }

    const state = getResumeState(job.id);
    if (!state) {
      res.status(400).json({ error: "Saved state not found." });
      return;
    }

    const baseUrl = buildBaseUrl(req.protocol, req.get("host"));
    res.json({ ok: true });
    void runJob(job.id, baseUrl, state);
  });

  app.post("/api/jobs/:id/skip-enrichment", requireAuthOrApiKey, (req, res) => {
    const job = getJob(req.params.id, req.auth?.userId);
    if (!job) {
      res.status(404).json({ error: "Not found." });
      return;
    }
    const success = skipEmailEnrichment(job.id);
    if (!success) {
      res.status(400).json({ error: "Failed to skip enrichment." });
      return;
    }
    res.json({ ok: true });
  });

  // Clear dedup entries for this job only, so its leads can be scraped again.
  app.delete("/api/jobs/:id/dedup", requireAuthOrApiKey, async (req, res) => {
    const job = getJob(req.params.id, req.auth?.userId);
    if (!job) { res.status(404).json({ error: "Not found." }); return; }
    try {
      const removed = await clearJobDedup(job);
      res.json({ ok: true, removed });
    } catch {
      res.status(500).json({ error: "Failed to clear dedup for this job." });
    }
  });

  // Re-check websites of an existing job's leads for missing phones and emails (no new Maps scraping).
  app.post("/api/jobs/:id/re-enrich", requireAuthOrApiKey, (req, res) => {
    const job = getJob(req.params.id, req.auth?.userId);
    if (!job) { res.status(404).json({ error: "Not found." }); return; }
    try {
      res.json(startReEnrich(job.id));
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : "Failed." });
    }
  });

  app.get("/api/jobs/:id/re-enrich", requireAuthOrApiKey, (req, res) => {
    const job = getJob(req.params.id, req.auth?.userId);
    if (!job) { res.status(404).json({ error: "Not found." }); return; }
    res.json(getReEnrichStatus(job.id));
  });

  // AI quality check (NVIDIA) on an existing job's leads.
  app.post("/api/jobs/:id/ai-check", requireAuthOrApiKey, (req, res) => {
    const job = getJob(req.params.id, req.auth?.userId);
    if (!job) { res.status(404).json({ error: "Not found." }); return; }
    try {
      res.json(startAiCheck(job.id));
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : "Failed." });
    }
  });

  app.get("/api/jobs/:id/ai-check", requireAuthOrApiKey, (req, res) => {
    const job = getJob(req.params.id, req.auth?.userId);
    if (!job) { res.status(404).json({ error: "Not found." }); return; }
    res.json(getAiCheckStatus(job.id));
  });

  // LinkedIn leads of a job, for the extension to read the Phone field in the user's logged-in Chrome.
  app.get("/api/jobs/:id/linkedin-targets", requireAuthOrApiKey, (req, res) => {
    const job = getJob(req.params.id, req.auth?.userId);
    if (!job) { res.status(404).json({ error: "Not found." }); return; }
    res.json({ targets: getLinkedInTargets(job) });
  });

  app.post("/api/jobs/:id/linkedin-phone", requireAuthOrApiKey, async (req, res) => {
    const job = getJob(req.params.id, req.auth?.userId);
    if (!job) { res.status(404).json({ error: "Not found." }); return; }
    const { index, url, phone } = req.body || {};
    if (typeof index !== "number" || typeof url !== "string") { res.status(400).json({ error: "index and url required." }); return; }
    try {
      res.json(await saveLinkedInPhone(job.id, index, url, String(phone || ""), extractPhoneFromText));
    } catch (e) {
      res.status(400).json({ error: e instanceof Error ? e.message : "Failed." });
    }
  });
}
