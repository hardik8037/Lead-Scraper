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
    // latestRows (live preview rows) can be large; the list doesn't need them.
    progress: job.progress ? { ...job.progress, latestRows: undefined } : job.progress,
    errorLog: job.errorLog.slice(-50),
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
    // Rows and CSV text are omitted (they made this list ~80 MB); downloads fetch /api/jobs/:id.
    result: job.result ? {
      ...job.result,
      rows: [],
      csv: "",
      fullCsv: undefined,
    } : null,
  };
}
