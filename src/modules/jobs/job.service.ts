import { randomUUID } from "node:crypto";
import { CFG } from "../../config";
import { searchGoogleMaps, createBrowserContext } from "../../scraper/googleMaps";
import { enrichRows } from "../../scraper/enricher";
import { saveExport } from "../../storage/fileStore";
import { filterNewRows, markRowsSeen } from "../../storage/dedupStore";
import {
  addJobError,
  getJob,
  insertJob,
  isPauseRequested,
  isSkipRequested,
  listRecoverableJobs,
  pruneJobs,
  saveResumeState,
  setPauseRequested,
  setSkipRequested,
  updateJob,
  isCancelRequested,
  setCancelRequested,
} from "../../storage/jobStore";
import { postJobWebhook } from "../../services/webhook";
import {
  CampaignRequest,
  LeadRecord,
  PausedJobState,
  ScrapeJob,
  ScrapeJobResult,
  SearchRequest,
  SearchRunProgress,
} from "../../types";
import { toCsv } from "../../utils/csv";
import { campaignQueryLabel, exportLabel, toSearchRequests } from "../campaigns/campaignInputs";

const MAX_HISTORY = CFG.MAX_JOB_HISTORY;
const BASE_DELAY = CFG.INTER_RUN_DELAY_MS;
const inFlightJobs = new Set<string>();

function nowIso(): string {
  return new Date().toISOString();
}

function interRunDelay(): number {
  return Math.floor(BASE_DELAY * (0.75 + Math.random() * 1.75));
}

function toSlug(v: string): string {
  return v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
}

function checkpointState(
  job: ScrapeJob,
  runs: ScrapeJobResult["runs"],
  rows: LeadRecord[],
  remainingSearches: SearchRequest[],
): PausedJobState {
  return {
    jobId: job.id,
    request: job.request,
    query: job.query,
    createdAt: job.createdAt,
    completedRuns: runs,
    collectedRows: rows,
    remainingSearches,
    pausedAt: nowIso(),
  };
}

async function buildResult(
  rawRows: LeadRecord[],
  enrichedCount: number,
  request: CampaignRequest,
  runs: ScrapeJobResult["runs"],
  baseUrl: string,
): Promise<ScrapeJobResult> {
  const { newRows, skippedCount } = await filterNewRows(rawRows);
  const csv = toCsv(newRows);
  const info = await saveExport(newRows, csv, exportLabel(request));
  await markRowsSeen(newRows);

  return {
    query: campaignQueryLabel(request),
    count: newRows.length,
    skippedDuplicates: skippedCount,
    enrichedCount,
    rows: newRows,
    csv,
    downloadName: `${toSlug(exportLabel(request)) || "leads"}.csv`,
    runs,
    files: {
      csvUrl: `${baseUrl}/exports/${info.fileBaseName}.csv`,
      jsonUrl: `${baseUrl}/exports/${info.fileBaseName}.json`,
    },
  };
}

async function runCampaignSearches(
  job: ScrapeJob,
  onProgress?: (progress: SearchRunProgress) => void,
  initRuns?: ScrapeJobResult["runs"],
  initRows?: LeadRecord[],
  resumeSearches?: SearchRequest[],
): Promise<{ rows: LeadRecord[]; runs: ScrapeJobResult["runs"]; failed: number; paused: boolean; remaining: SearchRequest[] }> {
  const searches = resumeSearches ?? toSearchRequests(job.request);
  const rows: LeadRecord[] = [...(initRows ?? [])];
  const runs: ScrapeJobResult["runs"] = [...(initRuns ?? [])];
  const totalRuns = runs.length + searches.length;
  let failed = 0;

  for (let searchIndex = 0; searchIndex < searches.length; searchIndex++) {
    const search = searches[searchIndex];
    if (isCancelRequested(job.id)) {
      throw new Error("CANCELLED");
    }
    if (isPauseRequested(job.id)) {
      return { rows, runs, failed, paused: true, remaining: searches.slice(searchIndex) };
    }

    const query = `${search.category} in ${search.city}`;
    onProgress?.({
      stage: "collecting-results",
      message: `Running: ${query}`,
      totalPlaces: 0,
      processedPlaces: 0,
      rowsCollected: rows.length,
      totalRuns,
      processedRuns: runs.length,
      currentQuery: query,
      remainingSearches: searches.length - searchIndex,
    });

    try {
      if (isSkipRequested(job.id)) {
        setSkipRequested(job.id, false);
        runs.push({ query, count: 0, status: "failed", error: "Skipped by user" });
        continue;
      }

      const resultRows = await searchGoogleMaps(search, {
        onProgress: progress =>
          onProgress?.({
            ...progress,
            message: `${query}: ${progress.message}`,
            rowsCollected: rows.length + progress.rowsCollected,
            totalRuns,
            processedRuns: runs.length,
            currentQuery: query,
            remainingSearches: searches.length - searchIndex,
          }),
        isPaused: () => isPauseRequested(job.id),
        isSkipped: () => isSkipRequested(job.id),
        isCancelled: () => isCancelRequested(job.id),
        onError: (message, url) => addJobError(job.id, message, url),
        proxySeed: `${job.id}:${searchIndex}`,
      });

      rows.push(...resultRows);
      runs.push({ query, count: resultRows.length, status: "completed", error: null });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown";
      if (message === "CANCELLED") {
        throw error;
      }
      if (message === "PAUSED") {
        return { rows, runs, failed, paused: true, remaining: searches.slice(searchIndex) };
      }
      if (message === "SKIPPED") {
        setSkipRequested(job.id, false);
        runs.push({ query, count: 0, status: "failed", error: "Skipped by user" });
      } else {
        failed += 1;
        addJobError(job.id, message);
        runs.push({ query, count: 0, status: "failed", error: message });
      }
    }

    saveResumeState(job.id, checkpointState(job, runs, rows, searches.slice(searchIndex + 1)));

    if (searchIndex < searches.length - 1 && !isPauseRequested(job.id)) {
      const delay = interRunDelay();
      onProgress?.({
        stage: "collecting-results",
        message: `Cooling ${(delay / 1000).toFixed(1)}s before next search...`,
        totalPlaces: 0,
        processedPlaces: 0,
        rowsCollected: rows.length,
        totalRuns,
        processedRuns: runs.length,
        remainingSearches: searches.length - searchIndex - 1,
      });
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }

  if (runs.filter(run => run.status !== "failed").length === 0 && runs.length > 0) {
    throw new Error("All searches failed.");
  }

  return { rows, runs, failed, paused: false, remaining: [] };
}

export function createJob(request: CampaignRequest, ownerUserId: string | null = null): ScrapeJob {
  const timestamp = nowIso();
  const job: ScrapeJob = {
    id: randomUUID(),
    ownerUserId,
    status: "queued",
    request,
    query: campaignQueryLabel(request),
    createdAt: timestamp,
    updatedAt: timestamp,
    progress: { stage: "queued", message: "Queued.", totalPlaces: 0, processedPlaces: 0, rowsCollected: 0 },
    result: null,
    errorLog: [],
    error: null,
  };

  insertJob(job);
  return job;
}

export async function runJob(jobId: string, baseUrl: string, resumeState?: PausedJobState): Promise<void> {
  if (inFlightJobs.has(jobId)) return;

  const job = getJob(jobId);
  if (!job) return;

  inFlightJobs.add(jobId);
  setPauseRequested(jobId, false);
  setCancelRequested(jobId, false);
  const rowsCollected = resumeState ? (resumeState.collectedRows?.length ?? 0) : 0;
  const processedRuns = resumeState ? (resumeState.completedRuns?.length ?? 0) : 0;
  const totalRuns = resumeState ? (processedRuns + (resumeState.remainingSearches?.length ?? 0)) : 0;

  updateJob(jobId, {
    status: "running",
    progress: {
      stage: "collecting-results",
      message: resumeState ? "Resuming search..." : "Opening search...",
      totalPlaces: 0,
      processedPlaces: 0,
      rowsCollected,
      totalRuns,
      processedRuns,
    },
    error: null,
  });

  try {
    const freshJob = getJob(jobId);
    if (!freshJob) return;

    const { rows, runs, failed, paused, remaining } = await runCampaignSearches(
      freshJob,
      progress => updateJob(jobId, { status: "running", progress }),
      resumeState?.completedRuns,
      resumeState?.collectedRows,
      resumeState?.remainingSearches,
    );

    if (paused) {
      const state = checkpointState(freshJob, runs, rows, remaining);
      saveResumeState(jobId, state);
      updateJob(jobId, {
        status: "paused",
        progress: {
          stage: "paused",
          message: `Paused - ${rows.length} rows saved, ${remaining.length} searches left.`,
          totalPlaces: 0,
          processedPlaces: 0,
          rowsCollected: rows.length,
          totalRuns: runs.length + remaining.length,
          processedRuns: runs.length,
          remainingSearches: remaining.length,
        },
      });
      return;
    }

    let finalRows = rows;
    let enrichedCount = 0;

    if ((freshJob.request.enableEmailEnrichment || freshJob.request.enablePhoneEnrichment) && rows.length > 0) {
      const startIndex = resumeState?.enrichmentIndex ?? 0;
      let lastEnrichedIndex = startIndex;

      updateJob(jobId, {
        status: "running",
        progress: {
          stage: "enriching",
          message: `Enriching ${rows.length} leads...`,
          totalPlaces: rows.length,
          processedPlaces: startIndex,
          rowsCollected: rows.length,
        },
      });

      const { browser, context } = await createBrowserContext(jobId);
      try {
        finalRows = await enrichRows(
          context,
          rows,
          {
            enableEmail: freshJob.request.enableEmailEnrichment,
            enablePhone: freshJob.request.enablePhoneEnrichment,
          },
          (done, total, enriched) => {
            enrichedCount = enriched;
            lastEnrichedIndex = done;
            updateJob(jobId, {
              status: "running",
              progress: {
                stage: "enriching",
                message: `${done}/${total} enriched - ${enriched} emails.`,
                totalPlaces: total,
                processedPlaces: done,
                rowsCollected: rows.length,
                enrichedCount: enriched,
              },
            });
          },
          startIndex,
          () => isPauseRequested(jobId),
          () => isCancelRequested(jobId),
        );
      } finally {
        await context.close().catch(() => {});
        await browser.close().catch(() => {});
      }

      if (isCancelRequested(jobId)) {
        setCancelRequested(jobId, false);
        saveResumeState(jobId, null);
        throw new Error("CANCELLED");
      }

      if (isPauseRequested(jobId)) {
        const state = checkpointState(freshJob, runs, finalRows, []);
        state.enrichmentIndex = lastEnrichedIndex;
        saveResumeState(jobId, state);
        updateJob(jobId, {
          status: "paused",
          progress: {
            stage: "paused",
            message: `Paused - ${finalRows.length} rows saved, enriched ${lastEnrichedIndex}/${rows.length}.`,
            totalPlaces: rows.length,
            processedPlaces: lastEnrichedIndex,
            rowsCollected: finalRows.length,
            totalRuns: runs.length,
            processedRuns: runs.length,
          },
        });
        return;
      }
    }

    updateJob(jobId, {
      status: "running",
      progress: {
        stage: "saving-export",
        message: "Saving results...",
        totalPlaces: finalRows.length,
        processedPlaces: finalRows.length,
        rowsCollected: finalRows.length,
        totalRuns: runs.length,
        processedRuns: runs.length,
      },
    });

    const result = await buildResult(finalRows, enrichedCount, freshJob.request, runs, baseUrl);
    saveResumeState(jobId, null);

    const warn = [
      failed > 0 ? `${failed} searches failed.` : "",
      result.skippedDuplicates > 0 ? `${result.skippedDuplicates} dupes.` : "",
      enrichedCount > 0 ? `${enrichedCount} emails found.` : "",
    ]
      .filter(Boolean)
      .join(" ");

    const completed = updateJob(jobId, {
      status: "completed",
      progress: {
        stage: "completed",
        message: `Done - ${result.count} leads.${warn ? ` ${warn}` : ""}`,
        totalPlaces: result.count,
        processedPlaces: result.count,
        rowsCollected: result.count,
        enrichedCount,
        totalRuns: runs.length,
        processedRuns: runs.length,
      },
      result,
      error: null,
    });

    if (completed) {
      void postJobWebhook(completed).catch(error => {
        addJobError(jobId, error instanceof Error ? error.message : "Webhook failed");
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    addJobError(jobId, message);
    saveResumeState(jobId, null);
    const dispMessage = message === "CANCELLED" ? "Cancelled by user." : message;
    updateJob(jobId, {
      status: "failed",
      progress: { stage: "failed", message: dispMessage, totalPlaces: 0, processedPlaces: 0, rowsCollected: 0 },
      error: dispMessage,
    });
  } finally {
    inFlightJobs.delete(jobId);
    pruneJobs(MAX_HISTORY);
  }
}

export function recoverJobs(): void {
  for (const { job, resumeState } of listRecoverableJobs()) {
    if (job.status === "completed" || job.status === "failed") continue;
    const state = resumeState ?? checkpointState(job, [], [], toSearchRequests(job.request));
    saveResumeState(job.id, state);
    updateJob(job.id, {
      status: "paused",
      progress: {
        stage: "paused",
        message: `Recovered after restart - ${state.collectedRows.length} rows saved, ${state.remainingSearches.length} searches left.`,
        totalPlaces: 0,
        processedPlaces: 0,
        rowsCollected: state.collectedRows.length,
        totalRuns: state.completedRuns.length + state.remainingSearches.length,
        processedRuns: state.completedRuns.length,
        remainingSearches: state.remainingSearches.length,
      },
      error: null,
    });
    setPauseRequested(job.id, false);
  }
}


