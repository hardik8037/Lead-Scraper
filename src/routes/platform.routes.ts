import { Express, Request, Response } from "express";
import { browserPool, metricsCollector, proxyManager } from "../browser";
import os from "os";
import db from "../storage/db";

export function registerPlatformRoutes(app: Express): void {
  app.get("/api/platform/metrics", (req: Request, res: Response) => {
    try {
      const status = browserPool.getStatus();
      const telemetry = metricsCollector.getSnapshot();
      
      const system = {
        uptime: process.uptime(),
        memoryUsage: process.memoryUsage(),
        totalMem: os.totalmem(),
        freeMem: os.freemem(),
        cpus: os.cpus().length,
        loadAvg: os.loadavg()
      };

      // Extract proxy status via casting since we know the internals
      const pm = proxyManager as any;
      const proxyTotal = pm.proxies ? pm.proxies.length : 0;
      const proxyHealthy = pm.proxies && pm.healthMonitor ? pm.proxies.filter((p: any) => pm.healthMonitor.isHealthy(p.raw)).length : 0;
      
      const proxies = {
        total: proxyTotal,
        healthy: proxyHealthy,
        cooldown: proxyTotal - proxyHealthy
      };

      const activeJobs = db.prepare("SELECT id, request_json, progress_json, status, created_at, updated_at FROM jobs WHERE status IN ('running', 'paused', 'queued', 'completed') ORDER BY updated_at DESC LIMIT 5").all() as any[];
      const jobs = activeJobs.map(j => ({
        id: j.id,
        status: j.status,
        progress: JSON.parse(j.progress_json || "{}"),
        request: JSON.parse(j.request_json || "{}"),
        updated_at: j.updated_at
      }));

      let totalJobs = 0;
      let totalLeads = 0;
      try {
        const agg = db.prepare("SELECT COUNT(id) as totalJobs, SUM(CAST(json_extract(progress_json, '$.rowsCollected') AS INTEGER)) as totalLeads FROM jobs").get() as any;
        if (agg) {
          totalJobs = agg.totalJobs || 0;
          totalLeads = agg.totalLeads || 0;
        }
      } catch(err) {}

      res.json({ 
        success: true, 
        data: { pool: status, telemetry, system, proxies, jobs, lifetime: { totalJobs, totalLeads } } 
      });
    } catch (e: any) {
      res.status(500).json({ success: false, error: e.message });
    }
  });
}
