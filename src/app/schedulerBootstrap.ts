import { getProxyPoolSize } from "../scraper/proxyPool";
import { CFG } from "../config";
import { startScheduler } from "../scheduler";
import { createJob, recoverJobs, runJob } from "../modules/jobs/job.service";
import { ScheduleRecord } from "../types";

export function bootstrapBackgroundProcesses(): void {
  recoverJobs();

  startScheduler((schedule: ScheduleRecord) => {
    const job = createJob(schedule.request, schedule.ownerUserId ?? null);
    void runJob(job.id, `http://127.0.0.1:${CFG.PORT}`);
  });

  if (CFG.API_KEY) console.log("[security] API key ENABLED");
  if (CFG.CAPTCHA_KEY) console.log("[captcha] 2captcha ENABLED");
  if (getProxyPoolSize()) console.log(`[proxy] ${getProxyPoolSize()} proxy(s) loaded`);
  console.log("[storage] SQLite ENABLED");
  console.log("[scheduler] Enabled");
}
