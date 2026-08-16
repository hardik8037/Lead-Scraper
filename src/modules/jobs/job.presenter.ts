import { ScrapeJob, ScrapeJobListItem } from "../../types";

export function toListItem(job: ScrapeJob): ScrapeJobListItem {
  // Use live progress count during running, fall back to final result count
  const liveRows = job.progress?.rowsCollected ?? 0;
  const finalRows = job.result?.count ?? 0;
  return {
    id: job.id,
    status: job.status,
    query: job.query,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    progress: job.progress,
    request: job.request,
    count: Math.max(liveRows, finalRows),
    skippedDuplicates: job.result?.skippedDuplicates ?? 0,
    enrichedCount: job.result?.enrichedCount ?? (job.progress?.enrichedCount ?? 0),
    errorCount: job.errorLog.length,
    downloadName: job.result?.downloadName ?? null,
    csvUrl: job.result?.files?.csvUrl ?? null,
    fullDownloadName: job.result?.fullDownloadName ?? null,
    fullCsvUrl: job.result?.fullFiles?.csvUrl ?? null,
    error: job.error,
    result: job.result ? {
      ...job.result,
      rows: [] // Omit rows to save bandwidth in list view
    } : null,
  };
}
