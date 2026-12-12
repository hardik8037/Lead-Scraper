import { randomUUID } from "node:crypto";
import { chromium } from "playwright";
import { browserPool, metricsCollector } from "../../browser";
import { CFG } from "../../config";
import { searchGoogleMaps, createBrowserContext } from "../../scraper/googleMaps";
import { searchDirectorySource, SourceType, enginesForCountry } from "../../scraper/directoryScraper";
import { enrichRows } from "../../scraper/enricher";
import { categoriesForKeyword } from "../../utils/aiTerms";
import { isKeywordAccurate } from "../../scraper/relevanceFilter";
import { completeFromMaps } from "../../scraper/mapsLookup";
import { searchOverture } from "../../scraper/overture";
import { dropUnprovenSite } from "../../scraper/siteMatch";
import { enrichExecutiveDetails } from "../../scraper/executiveEnricher";
import { rankLeadPhones } from "../../utils/phoneRank";
import { runWithCountry, currentCountry } from "../../utils/phone";
import { mergeMasterLeads, nameKey, similarNames } from "../../storage/masterMerger";
import { verifyEmailDeliverability } from "../../utils/emailVerifier";
import { verifyWhatsappNumber } from "../../utils/whatsappVerifier";
import { saveExport } from "../../storage/fileStore";
import { filterNewRows, markRowsSeen } from "../../storage/dedupStore";
import {
  addJobError,
  getJob,
  insertJob,
  isPauseRequested,
  isSkipRequested,
  isEnrichmentSkipped, getCampaignName,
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
import { aiCheckRows, isAiRejected } from "../../utils/aiRelevance";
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
  // 1. Save Clean (Deduplicated) Leads. Leads the AI check rejected stay only in the Full file.
  const { newRows, skippedCount } = await filterNewRows(rawRows.filter(r => !isAiRejected(r)));
  const csv = toCsv(newRows);
  const info = await saveExport(newRows, csv, exportLabel(request));
  await markRowsSeen(newRows);

  // 2. Save Full (Including Duplicates) Leads
  const fullCsv = toCsv(rawRows);
  const fullInfo = await saveExport(rawRows, fullCsv, `${exportLabel(request)}-full`);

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
    fullCsv,
    fullDownloadName: `${toSlug(exportLabel(request)) || "leads"}-full.csv`,
    fullCount: rawRows.length,
    fullFiles: {
      csvUrl: `${baseUrl}/exports/${fullInfo.fileBaseName}.csv`,
      jsonUrl: `${baseUrl}/exports/${fullInfo.fileBaseName}.json`,
    },
  };
}

function isNetworkDisconnectedError(message: string): boolean {
  const lower = (message || "").toLowerCase();
  return (
    lower.includes("err_internet_disconnected") ||
    lower.includes("err_name_not_resolved") ||
    lower.includes("err_connection_reset") ||
    lower.includes("err_address_unreachable") ||
    lower.includes("enotfound") ||
    lower.includes("econnrefused") ||
    lower.includes("fetch failed") ||
    lower.includes("networkerror") ||
    lower.includes("internet disconnected")
  );
}

async function executeWithSelfHealing<T>(
  fn: () => Promise<T>,
  maxRetries: number = 3,
  onRetry?: (attempt: number, error: Error) => void
): Promise<T> {
  let attempt = 0;
  while (attempt < maxRetries) {
    try {
      return await fn();
    } catch (err: any) {
      attempt++;
      const msg = String(err?.message || err);
      if (msg === "CANCELLED" || msg === "PAUSED" || msg === "SKIPPED") {
        throw err;
      }
      if (attempt >= maxRetries) {
        throw err;
      }
      onRetry?.(attempt, err instanceof Error ? err : new Error(msg));
      await new Promise(r => setTimeout(r, attempt * 1200));
    }
  }
  return await fn();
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

      const sources = (job.request.sources && job.request.sources.length > 0) 
        ? job.request.sources as SourceType[] 
        : ["google_maps" as SourceType];
      const runGoogleMaps = sources.includes("all" as SourceType) || sources.includes("google_maps" as SourceType);
      const dirSources = sources.includes("all" as SourceType) ? enginesForCountry(currentCountry()) : sources.filter(s => s !== "google_maps" && s !== "overture");
      const runOverture = sources.includes("all") || sources.includes("overture");

      const goodCategoriesSoon = categoriesForKeyword(search.category, job.request.keywordHints?.[search.category]); // asked while the search runs

      let resultRows: LeadRecord[] = [];
      let hadError: string | null = null;

      if (runGoogleMaps) {
        try {
          const mapsRows = await executeWithSelfHealing(
            async () => searchGoogleMaps(search, {
              onProgress: progress => {
                const liveNewRows = progress.latestRows && progress.latestRows.length > 0 ? progress.latestRows : [];
                const combinedRows = [...rows, ...resultRows, ...liveNewRows];
                if (liveNewRows.length > 0) {
                  saveResumeState(job.id, checkpointState(job, runs, combinedRows, searches.slice(searchIndex)));
                }
                const liveEmails = combinedRows.filter(r => Boolean(r.email)).length;
                onProgress?.({
                  ...progress,
                  message: `${query}: ${progress.message}`,
                  rowsCollected: combinedRows.length,
                  enrichedCount: liveEmails,
                  totalRuns,
                  processedRuns: runs.length,
                  currentQuery: query,
                  remainingSearches: searches.length - searchIndex,
                });
              },
              isPaused: () => isPauseRequested(job.id),
              isSkipped: () => isSkipRequested(job.id),
              isCancelled: () => isCancelRequested(job.id),
              onError: (message, url) => addJobError(job.id, message, url),
              proxySeed: `${job.id}:${searchIndex}`,
              skipUrls: new Set(rows.map(r => r.mapsUrl).filter(Boolean) as string[]),
            }),
            3,
            (attempt, err) => {
              onProgress?.({
                stage: "collecting-results",
                message: `⚠️ Self-healing retry ${attempt}/3 for ${query}: ${err.message}`,
                totalPlaces: 0,
                processedPlaces: 0,
                rowsCollected: rows.length + resultRows.length,
                totalRuns,
                processedRuns: runs.length,
                currentQuery: query,
                remainingSearches: searches.length - searchIndex,
              });
            }
          );
          resultRows.push(...mapsRows);
        } catch (err: any) {
          const msg = err instanceof Error ? err.message : String(err || "Unknown");
          if (msg === "CANCELLED") {
            throw err;
          }
          if (msg === "PAUSED") {
            return { rows: [...rows, ...resultRows], runs, failed, paused: true, remaining: searches.slice(searchIndex) };
          }
          if (msg === "SKIPPED") {
            throw err;
          } else if (isNetworkDisconnectedError(msg)) {
            addJobError(job.id, `Internet disconnected (${msg}). Auto-pausing job.`);
            return { rows: [...rows, ...resultRows], runs, failed, paused: true, remaining: searches.slice(searchIndex) };
          } else {
            hadError = msg;
            addJobError(job.id, `Google Maps error: ${msg}`);
          }
        }
      }

      if (runOverture) {
        onProgress?.({
          stage: "collecting-results",
          message: `${query}: reading Overture Maps`,
          totalPlaces: 0,
          processedPlaces: 0,
          rowsCollected: rows.length + resultRows.length,
          totalRuns,
          processedRuns: runs.length,
          currentQuery: query,
          remainingSearches: searches.length - searchIndex,
        });
        try {
          const found = await searchOverture(search, { country: currentCountry(), states: job.request.states, hint: job.request.keywordHints?.[search.category] });
          const have = [...rows, ...resultRows];
          const phones = new Set(have.flatMap(r => [r.phone, r.mapsPhone, r.websitePhone]).filter(Boolean));
          const names = have.filter(r => r.city === search.city).map(r => nameKey(r.name));
          resultRows.push(...found.filter(r => !(r.phone && phones.has(r.phone)) && !names.some(n => similarNames(n, nameKey(r.name)))));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (!runGoogleMaps && !dirSources.length) hadError = msg;
          addJobError(job.id, `Overture Maps error: ${msg}`);
        }
        if (isCancelRequested(job.id)) throw new Error("CANCELLED");
        if (isSkipRequested(job.id)) throw new Error("SKIPPED");
        if (isPauseRequested(job.id)) return { rows: [...rows, ...resultRows], runs, failed, paused: true, remaining: searches.slice(searchIndex) };
      }

      if (dirSources.length > 0) {
        try {
          const dirRows = await executeWithSelfHealing(
            async () => searchDirectorySource(dirSources, search, {
              onProgress: progress => {
                const liveNewRows = progress.latestRows && progress.latestRows.length > 0 ? progress.latestRows : [];
                const combinedRows = [...rows, ...resultRows, ...liveNewRows];
                if (liveNewRows.length > 0) {
                  saveResumeState(job.id, checkpointState(job, runs, combinedRows, searches.slice(searchIndex)));
                }
                const liveEmails = combinedRows.filter(r => Boolean(r.email)).length;
                onProgress?.({
                  ...progress,
                  message: `${query}: ${progress.message}`,
                  rowsCollected: combinedRows.length,
                  enrichedCount: liveEmails,
                  totalRuns,
                  processedRuns: runs.length,
                  currentQuery: query,
                  remainingSearches: searches.length - searchIndex,
                });
              },
              isPaused: () => isPauseRequested(job.id),
              isSkipped: () => isSkipRequested(job.id),
              isCancelled: () => isCancelRequested(job.id),
              onError: (message, url) => addJobError(job.id, message, url),
              proxySeed: `${job.id}:${searchIndex}-dir`,
            }),
            3,
            (attempt, err) => {
              onProgress?.({
                stage: "collecting-results",
                message: `⚠️ Self-healing directory retry ${attempt}/3 for ${query}: ${err.message}`,
                totalPlaces: 0,
                processedPlaces: 0,
                rowsCollected: rows.length + resultRows.length,
                totalRuns,
                processedRuns: runs.length,
                currentQuery: query,
                remainingSearches: searches.length - searchIndex,
              });
            }
          );
          resultRows.push(...await completeFromMaps(dirRows, [...rows, ...resultRows], {
            isPaused: () => isPauseRequested(job.id),
            isSkipped: () => isSkipRequested(job.id),
            isCancelled: () => isCancelRequested(job.id),
            proxySeed: `${job.id}:${searchIndex}:lookup`,
          }));
        } catch (err: any) {
          const msg = err instanceof Error ? err.message : String(err || "Unknown");
          if (msg === "CANCELLED") {
            throw err;
          }
          if (msg === "PAUSED") {
            return { rows: [...rows, ...resultRows], runs, failed, paused: true, remaining: searches.slice(searchIndex) };
          }
          if (msg === "SKIPPED") {
            throw err;
          } else if (isNetworkDisconnectedError(msg)) {
            addJobError(job.id, `Internet disconnected (${msg}). Auto-pausing job.`);
            return { rows: [...rows, ...resultRows], runs, failed, paused: true, remaining: searches.slice(searchIndex) };
          } else {
            hadError = msg;
            addJobError(job.id, `Directory error: ${msg}`);
          }
        }
      }

      // Drop leads already collected by an earlier search in this job (e.g. Delhi and Central Delhi return the same LinkedIn companies).
      const leadKey = (r: LeadRecord) => (r.sourceUrl || r.mapsUrl || "").toLowerCase().replace(/^https?:\/\/[a-z]{2,3}\.linkedin\.com/, "https://www.linkedin.com").replace(/\/+$/, "") || `${r.name}|${r.address}`.toLowerCase();
      const seenKeys = new Set(rows.map(leadKey));
      const hint = job.request.keywordHints?.[search.category];
      const goodCategories = await goodCategoriesSoon;
      const filtered = resultRows.filter(row => {
        if (!isKeywordAccurate(row, search.category, search.city, hint, goodCategories)) return false;
        const k = leadKey(row);
        if (seenKeys.has(k)) return false;
        seenKeys.add(k);
        return true;
      });
      rows.push(...filtered);
      if (hadError && filtered.length === 0) {
        failed += 1;
        runs.push({ query, count: 0, status: "failed", error: hadError });
      } else {
        runs.push({ query, count: filtered.length, status: "completed", error: hadError });
      }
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
      } else if (isNetworkDisconnectedError(message)) {
        addJobError(job.id, `Internet disconnected (${message}). Auto-pausing job.`);
        return { rows, runs, failed, paused: true, remaining: searches.slice(searchIndex) };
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
      // Interruptible sleep — check pause/cancel every 500ms
      const sleepEnd = Date.now() + delay;
      while (Date.now() < sleepEnd) {
        if (isPauseRequested(job.id)) {
          return { rows, runs, failed, paused: true, remaining: searches.slice(searchIndex + 1) };
        }
        if (isCancelRequested(job.id)) {
          throw new Error("CANCELLED");
        }
        await new Promise(resolve => setTimeout(resolve, Math.min(500, sleepEnd - Date.now())));
      }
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

/** Runs a job with its country set for all phone parsing (see runWithCountry in utils/phone.ts). */
export function runJob(jobId: string, baseUrl: string, resumeState?: PausedJobState): Promise<void> {
  return runWithCountry(getJob(jobId)?.request?.country, () => runJobInCountry(jobId, baseUrl, resumeState));
}

async function runJobInCountry(jobId: string, baseUrl: string, resumeState?: PausedJobState): Promise<void> {
  if (inFlightJobs.has(jobId)) return;

  const job = getJob(jobId);
  if (!job) return;

  inFlightJobs.add(jobId);
  setPauseRequested(jobId, false);
  setCancelRequested(jobId, false);
  setSkipRequested(jobId, false);
  // Small delay to ensure DB flag writes flush before the scraper reads them
  await new Promise(resolve => setTimeout(resolve, 50));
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

      const latestError = freshJob.errorLog?.[freshJob.errorLog.length - 1]?.message || "";
      const isNet = isNetworkDisconnectedError(latestError);

      const msg = isNet
        ? `Paused automatically: Internet disconnected. ${rows.length} rows saved, ${remaining.length} searches left. Click Resume when back online.`
        : `Paused - ${rows.length} rows saved, ${remaining.length} searches left.`;

      updateJob(jobId, {
        status: "paused",
        progress: {
          stage: "paused",
          message: msg,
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

    let finalRows = rows.map(dropUnprovenSite);
    let enrichedCount = 0;

    if (freshJob.request.enableEmailEnrichment !== false) {
      setSkipRequested(jobId, false); // an earlier search skip must not skip enrichment
      updateJob(jobId, {
        status: "running",
        progress: {
          stage: "enriching",
          message: "Enriching email addresses from business websites...",
          totalPlaces: finalRows.length,
          processedPlaces: 0,
          rowsCollected: finalRows.length,
          totalRuns: runs.length,
          processedRuns: runs.length,
        },
      });

      try {
        const worker = await browserPool.acquire("enrichment");
        const browser = worker.browser;
        const enrichCtx = await browser.newContext();
        metricsCollector.attachNetworkTracker(enrichCtx);
        try {
          finalRows = await enrichRows(
            enrichCtx,
            finalRows,
            { enableEmail: true, enablePhone: true },
            (done, total, enriched) => {
              enrichedCount = enriched;
              updateJob(jobId, {
                status: "running",
                progress: {
                  stage: "enriching",
                  message: `Enriched ${done}/${total} websites (${enriched} emails found).`,
                  totalPlaces: total,
                  processedPlaces: done,
                  rowsCollected: finalRows.length,
                  totalRuns: runs.length,
                  processedRuns: runs.length,
                  enrichedCount: enriched,
                },
              });
            },
            0,
            () => isPauseRequested(jobId),
            () => isCancelRequested(jobId),
            () => isEnrichmentSkipped(jobId)
          );
        } finally {
          await enrichCtx.close().catch(() => {});
          worker.release();
        }
      } catch (err) {
        console.error("Email enrichment stage warning:", err);
      }
    }

    finalRows = mergeMasterLeads(finalRows, freshJob.request.country).map(rankLeadPhones);
    // No waste data: a lead with no phone, no email and no LinkedIn page to read a phone from is dropped.
    finalRows = finalRows.filter(r => r.phone || r.email || r.linkedinUrl || /linkedin\.com\/company\//.test(r.sourceUrl || ""));

    finalRows = await Promise.all(finalRows.map(async row => {
      const wa = verifyWhatsappNumber(row.phone, freshJob.request.country);
      let emailStatus = row.emailStatus || "";
      if (row.email && !emailStatus) {
        const ver = await verifyEmailDeliverability(row.email);
        emailStatus = ver.status;
      }
      return {
        ...row,
        hasWhatsapp: wa.hasWhatsapp,
        whatsappUrl: wa.whatsappUrl,
        emailStatus: emailStatus || (row.email ? "valid" : "unverified"),
      };
    }));

    if (freshJob.request.whatsappOnly) {
      finalRows = finalRows.filter(row => row.hasWhatsapp === "Yes");
    }

    let aiNote = "";
    if (freshJob.request.aiQualityCheck && finalRows.length) {
      const ai = await aiCheckRows(finalRows, freshJob.request.categories, (done, total) => {
        updateJob(jobId, {
          status: "running",
          progress: {
            stage: "enriching",
            message: `AI quality check: ${done}/${total} leads...`,
            totalPlaces: total, processedPlaces: done, rowsCollected: finalRows.length,
            enrichedCount, totalRuns: runs.length, processedRuns: runs.length,
          },
        });
      });
      finalRows = ai.rows;
      if (ai.summary.error) addJobError(jobId, ai.summary.error);
      if (ai.summary.checked) aiNote = `AI removed ${ai.summary.no} off-topic.`;
    }

    const totalFinalEmails = finalRows.filter(r => Boolean(r.email)).length;
    enrichedCount = Math.max(enrichedCount, totalFinalEmails);

    updateJob(jobId, {
      status: "running",
      progress: {
        stage: "saving-export",
        message: `Consolidated ${finalRows.length} master leads across networks...`,
        totalPlaces: finalRows.length,
        processedPlaces: finalRows.length,
        rowsCollected: finalRows.length,
        enrichedCount,
        totalRuns: runs.length,
        processedRuns: runs.length,
      },
    });

    const named = { ...freshJob.request, campaignName: getCampaignName(jobId) }; // may have been renamed while running
    const result = await buildResult(finalRows, enrichedCount, named, runs, baseUrl);
    saveResumeState(jobId, null);

    const warn = [
      failed > 0 ? `${failed} searches failed.` : "",
      result.skippedDuplicates > 0 ? `${result.skippedDuplicates} dupes.` : "",
      enrichedCount > 0 ? `${enrichedCount} emails found.` : "",
      aiNote,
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
        activeMs: Number(job.progress?.activeMs) || 0, // don't count the time the server was down
      },
      error: null,
    });
    setPauseRequested(job.id, false);
  }
}


