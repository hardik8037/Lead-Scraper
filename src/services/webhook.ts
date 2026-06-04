import { CFG } from "../config";
import { ScrapeJob } from "../types";

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function sendWebhook(url: string, payload: unknown): Promise<void> {
  let attempt = 0;
  let lastError: unknown = null;

  while (attempt < CFG.WEBHOOK_RETRY_MAX) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CFG.WEBHOOK_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Webhook failed with HTTP ${res.status}`);
      return;
    } catch (err) {
      lastError = err;
      attempt += 1;
      if (attempt >= CFG.WEBHOOK_RETRY_MAX) break;
      await sleep(CFG.WEBHOOK_RETRY_BASE_MS * attempt);
    } finally {
      clearTimeout(timer);
    }
  }

  if (lastError instanceof Error) throw lastError;
  throw new Error("Webhook failed after retries.");
}

export async function postJobWebhook(job: ScrapeJob): Promise<void> {
  const url = job.request.webhookUrl || CFG.DEFAULT_WEBHOOK_URL;
  if (!url || !job.result) return;

  const payload = {
    jobId: job.id,
    status: job.status,
    query: job.query,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    progress: job.progress,
    result: {
      count: job.result.count,
      skippedDuplicates: job.result.skippedDuplicates,
      enrichedCount: job.result.enrichedCount,
      downloadName: job.result.downloadName,
      files: job.result.files,
      runs: job.result.runs,
    },
  };

  await sendWebhook(url, payload);
}

export async function testWebhook(url: string): Promise<void> {
  await sendWebhook(url, {
    type: "webhook_test",
    ok: true,
    sentAt: new Date().toISOString(),
    message: "LeadScraper test webhook",
  });
}
