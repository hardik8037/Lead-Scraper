import { ScrapeJob, ScrapeJobListItem } from "../../types";

export function toListItem(job: ScrapeJob): ScrapeJobListItem {
  return {
    id: job.id,
    status: job.status,
    query: job.query,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    progress: job.progress,
    count: job.result?.count ?? 0,
    skippedDuplicates: job.result?.skippedDuplicates ?? 0,
    enrichedCount: job.result?.enrichedCount ?? 0,
    errorCount: job.errorLog.length,
    downloadName: job.result?.downloadName ?? null,
    csvUrl: job.result?.files.csvUrl ?? null,
    error: job.error,
  };
}
